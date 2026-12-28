import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import {
  crc32,
  parsePlainZip,
  validatePr,
  MAX_ZIP_ENTRIES,
  MAX_TOTAL_UNCOMPRESSED_BYTES
} from '../scripts/validate_pr.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

/**
 * Helper: build a custom ZIP buffer with full control over flags, method,
 * externalAttr, ZIP64 sentinels, duplicate entries, etc. for testing.
 */
function buildCustomZip(entries, zipOptions = {}) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name, 'utf8');
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data ?? '', 'utf8');
    const method = e.method ?? 8;
    const flags = e.flags ?? 0;
    const comp = e.compressedOverride ?? (method === 8 ? zlib.deflateRawSync(raw) : raw);
    const entryCrc = e.crcOverride ?? crc32(raw);
    const compSize = e.compSizeOverride ?? comp.length;
    const uncompSize = e.uncompSizeOverride ?? raw.length;
    const extra = e.extra ?? Buffer.alloc(0);
    const cdExtra = e.cdExtra ?? extra;
    const externalAttr = e.externalAttr ?? (0o100644 << 16);
    const versionMadeBy = e.versionMadeBy ?? ((3 << 8) | 20);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(e.lfhFlags ?? flags, 6);
    lfh.writeUInt16LE(e.lfhMethod ?? method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0x5c21, 12);
    lfh.writeUInt32LE(e.lfhCrcOverride ?? entryCrc, 14);
    lfh.writeUInt32LE(e.lfhCompSizeOverride ?? compSize, 18);
    lfh.writeUInt32LE(e.lfhUncompSizeOverride ?? uncompSize, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(extra.length, 28);

    const lfhBlock = Buffer.concat([lfh, nameBuf, extra, comp]);
    localParts.push(lfhBlock);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(versionMadeBy, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(flags, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0x5c21, 14);
    cdh.writeUInt32LE(entryCrc, 16);
    cdh.writeUInt32LE(compSize, 20);
    cdh.writeUInt32LE(uncompSize, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(cdExtra.length, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(e.diskStart ?? 0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(externalAttr >>> 0, 38);
    cdh.writeUInt32LE(e.lfhOffsetOverride ?? offset, 42);

    cdParts.push(Buffer.concat([cdh, nameBuf, cdExtra]));
    offset += lfhBlock.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const parts = [...localParts, cdBuf];

  if (zipOptions.zip64Locator) {
    const loc = Buffer.alloc(20);
    loc.writeUInt32LE(0x07064b50, 0);
    parts.push(loc);
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(zipOptions.diskNum ?? 0, 4);
  eocd.writeUInt16LE(zipOptions.cdStartDisk ?? 0, 6);
  eocd.writeUInt16LE(zipOptions.diskEntries ?? entries.length, 8);
  eocd.writeUInt16LE(zipOptions.totalEntries ?? entries.length, 10);
  eocd.writeUInt32LE(zipOptions.cdSize ?? cdBuf.length, 12);
  eocd.writeUInt32LE(zipOptions.cdOffset ?? offset, 16);
  eocd.writeUInt16LE(0, 20);
  parts.push(eocd);

  return Buffer.concat(parts);
}

function makeManifest(overrides = {}) {
  return {
    schemaVersion: 3,
    id: 'sample-flutter',
    name: 'Sample Flutter Module',
    version: '1.0.0',
    tier: 'second',
    format: 'flutter.BDM',
    entry: 'module.evc',
    permissions: ['storage', 'theme', 'toast'],
    modes: ['classroom', 'teacher'],
    ...overrides
  };
}

function makeEvc(magic = 'XVC\0') {
  return Buffer.concat([Buffer.from(magic, 'latin1'), Buffer.from('{"evcFormat":"dart_eval-0.7"}', 'utf8')]);
}

function withTempRepo(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bodock-validate-test-'));
  try {
    return fn(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function writeFlutterModuleFixture(root, {
  modId = 'sample-flutter',
  folderManifest = makeManifest({ id: modId }),
  archiveBuffer = null,
  archiveEntries = null,
  archiveOptions = {},
  writeArchive = true,
  method = 8,
  magic = 'XVC\0'
} = {}) {
  const modDir = path.join(root, 'second', modId);
  fs.mkdirSync(modDir, { recursive: true });
  fs.writeFileSync(path.join(modDir, 'manifest.json'), JSON.stringify(folderManifest, null, 2));

  let buf = archiveBuffer;
  if (writeArchive) {
    if (!buf) {
      const entries = archiveEntries ?? [
        { name: 'manifest.json', data: JSON.stringify(folderManifest, null, 2), method },
        { name: 'module.evc', data: makeEvc(magic), method },
        { name: 'lib/main.dart', data: 'void main() {}\n', method },
        { name: 'ui_ir.json', data: JSON.stringify({ schemaVersion: 1, moduleId: modId }), method }
      ];
      buf = buildCustomZip(entries, archiveOptions);
    }
    fs.writeFileSync(path.join(root, 'second', `${modId}.flutter.BDM`), buf);
  }
  return {
    buf,
    sha256: buf ? crypto.createHash('sha256').update(buf).digest('hex') : null,
    changedFiles: [
      `second/${modId}/manifest.json`,
      ...(writeArchive ? [`second/${modId}.flutter.BDM`] : [])
    ]
  };
}

// 1. Valid DEFLATE + XVC\0
test('1. valid DEFLATE .flutter.BDM with XVC\\0 magic passes as review for external author', () => {
  withTempRepo((root) => {
    const fx = writeFlutterModuleFixture(root, { method: 8, magic: 'XVC\0' });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, true);
    assert.equal(res.decision, 'review');
    assert.equal(res.autoMerge, false);
    assert.deepEqual(res.labels, ['needs-review']);
    assert.equal(res.modules.length, 1);
    assert.equal(res.modules[0].archiveSha256, fx.sha256);
    assert.equal(res.modules[0].archiveSizeBytes, fx.buf.length);
  });
});

// 2. Valid STORED + BDEC
test('2. valid STORED .flutter.BDM with BDEC magic passes as review', () => {
  withTempRepo((root) => {
    const fx = writeFlutterModuleFixture(root, { method: 0, magic: 'BDEC' });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, true);
    assert.equal(res.decision, 'review');
    assert.equal(res.modules[0].archiveSha256, fx.sha256);
  });
});

// 3. Invalid module.evc magic
test('3. rejects invalid module.evc magic header', () => {
  withTempRepo((root) => {
    const fx = writeFlutterModuleFixture(root, { magic: 'FAKE' });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /invalid magic header/i);
  });
});

// 4. Empty 0-byte module.evc
test('4. rejects 0-byte module.evc', () => {
  withTempRepo((root) => {
    const manifest = makeManifest();
    const fx = writeFlutterModuleFixture(root, {
      folderManifest: manifest,
      archiveEntries: [
        { name: 'manifest.json', data: JSON.stringify(manifest) },
        { name: 'module.evc', data: Buffer.alloc(0) },
        { name: 'lib/main.dart', data: 'void main() {}' },
        { name: 'ui_ir.json', data: '{}' }
      ]
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /empty or truncated/i);
  });
});

// 5. Missing module.evc
test('5. rejects archive missing module.evc', () => {
  withTempRepo((root) => {
    const manifest = makeManifest();
    const fx = writeFlutterModuleFixture(root, {
      folderManifest: manifest,
      archiveEntries: [
        { name: 'manifest.json', data: JSON.stringify(manifest) },
        { name: 'lib/main.dart', data: 'void main() {}' },
        { name: 'ui_ir.json', data: '{}' }
      ]
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /missing required root `module\.evc`/i);
  });
});

// 6. Missing lib/main.dart and ui_ir.json
test('6. rejects archive missing lib/main.dart or ui_ir.json', () => {
  withTempRepo((root) => {
    const manifest = makeManifest();
    const fx = writeFlutterModuleFixture(root, {
      folderManifest: manifest,
      archiveEntries: [
        { name: 'manifest.json', data: JSON.stringify(manifest) },
        { name: 'module.evc', data: makeEvc() }
      ]
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /lib\/main\.dart/);
    assert.match(res.errors.join('\n'), /ui_ir\.json/);
  });
});

// 7. Missing archive manifest.json
test('7. rejects archive missing root manifest.json', () => {
  withTempRepo((root) => {
    const fx = writeFlutterModuleFixture(root, {
      archiveEntries: [
        { name: 'module.evc', data: makeEvc() },
        { name: 'lib/main.dart', data: 'void main() {}' },
        { name: 'ui_ir.json', data: '{}' }
      ]
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /missing required root `manifest\.json`/i);
  });
});

// 8. Corrupt JSON in archive manifest.json
test('8. rejects corrupt JSON in archive manifest.json', () => {
  withTempRepo((root) => {
    const fx = writeFlutterModuleFixture(root, {
      archiveEntries: [
        { name: 'manifest.json', data: '{not-valid-json' },
        { name: 'module.evc', data: makeEvc() },
        { name: 'lib/main.dart', data: 'void main() {}' },
        { name: 'ui_ir.json', data: '{}' }
      ]
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /Invalid JSON in `second\/sample-flutter\.flutter\.BDM` root `manifest\.json`/);
  });
});

// 9. Archive manifest tier/format/entry mismatch
test('9. rejects archive manifest with wrong tier, format, or entry', () => {
  withTempRepo((root) => {
    const folderManifest = makeManifest();
    const badArchiveManifest = makeManifest({ tier: 'third', format: 'web.BDM', entry: 'index.html' });
    const fx = writeFlutterModuleFixture(root, {
      folderManifest,
      archiveEntries: [
        { name: 'manifest.json', data: JSON.stringify(badArchiveManifest) },
        { name: 'module.evc', data: makeEvc() },
        { name: 'lib/main.dart', data: 'void main() {}' },
        { name: 'ui_ir.json', data: '{}' }
      ]
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /`tier` must be "second"/);
    assert.match(res.errors.join('\n'), /`format` must be "flutter\.BDM"/);
    assert.match(res.errors.join('\n'), /`entry` must be "module\.evc"/);
  });
});

// 10. Folder vs archive manifest version/id mismatch
test('10. rejects folder vs archive manifest id and version mismatch', () => {
  withTempRepo((root) => {
    const folderManifest = makeManifest({ id: 'sample-flutter', version: '1.0.0' });
    const archManifest = makeManifest({ id: 'other-id', version: '2.0.0' });
    const fx = writeFlutterModuleFixture(root, {
      folderManifest,
      archiveEntries: [
        { name: 'manifest.json', data: JSON.stringify(archManifest) },
        { name: 'module.evc', data: makeEvc() },
        { name: 'lib/main.dart', data: 'void main() {}' },
        { name: 'ui_ir.json', data: '{}' }
      ]
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /archive filename base/);
    assert.match(res.errors.join('\n'), /does not match folder `manifest\.version`/);
  });
});

// 11. Missing .flutter.BDM archive when folder manifest declares format: "flutter.BDM"
test('11. rejects when folder manifest declares flutter.BDM but archive file is missing', () => {
  withTempRepo((root) => {
    const fx = writeFlutterModuleFixture(root, { writeArchive: false });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /Missing required archive `second\/sample-flutter\.flutter\.BDM`/);
  });
});

// 12. Non-ZIP file
test('12. rejects non-ZIP binary file', () => {
  withTempRepo((root) => {
    const fx = writeFlutterModuleFixture(root, {
      archiveBuffer: Buffer.from('THIS IS NOT A ZIP ARCHIVE AT ALL 1234567890')
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /PK\\x03\\x04/);
  });
});

// 13. Encrypted ZIP (bit 0)
test('13. rejects encrypted ZIP (flag bit 0)', () => {
  withTempRepo((root) => {
    const manifest = makeManifest();
    const fx = writeFlutterModuleFixture(root, {
      folderManifest: manifest,
      archiveEntries: [
        { name: 'manifest.json', data: JSON.stringify(manifest), flags: 0x0001 },
        { name: 'module.evc', data: makeEvc() },
        { name: 'lib/main.dart', data: 'void main() {}' },
        { name: 'ui_ir.json', data: '{}' }
      ]
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /Encrypted ZIP/i);
  });
});

// 14. Data descriptor flag (bit 3)
test('14. rejects ZIP with data descriptor flag (bit 3)', () => {
  withTempRepo((root) => {
    const manifest = makeManifest();
    const fx = writeFlutterModuleFixture(root, {
      folderManifest: manifest,
      archiveEntries: [
        { name: 'manifest.json', data: JSON.stringify(manifest), flags: 0x0008 },
        { name: 'module.evc', data: makeEvc() },
        { name: 'lib/main.dart', data: 'void main() {}' },
        { name: 'ui_ir.json', data: '{}' }
      ]
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /data descriptor/i);
  });
});

// 15. Unsupported compression method
test('15. rejects unsupported ZIP compression method (method=9)', () => {
  withTempRepo((root) => {
    const manifest = makeManifest();
    const fx = writeFlutterModuleFixture(root, {
      folderManifest: manifest,
      archiveEntries: [
        { name: 'manifest.json', data: JSON.stringify(manifest), method: 9, compressedOverride: Buffer.from('abc') },
        { name: 'module.evc', data: makeEvc() },
        { name: 'lib/main.dart', data: 'void main() {}' },
        { name: 'ui_ir.json', data: '{}' }
      ]
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /Unsupported ZIP compression method 9/i);
  });
});

// 16. ZIP64 locator / sentinel
test('16. rejects ZIP64 locator and sentinel values', () => {
  withTempRepo((root) => {
    const fx = writeFlutterModuleFixture(root, { archiveOptions: { zip64Locator: true } });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /ZIP64/i);
  });

  const sentinelZip = buildCustomZip([{ name: 'manifest.json', data: '{}' }], { totalEntries: 0xffff, diskEntries: 0xffff });
  const parsed = parsePlainZip(sentinelZip);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /ZIP64/i);
});

// 17. Zip-slip, absolute path, backslash, NUL byte
test('17. rejects zip-slip (..), absolute path, backslash, and NUL byte in entry names', () => {
  for (const badName of ['../evil.txt', '/etc/passwd', 'lib\\main.dart', 'lib/main.dart\0x']) {
    const zip = buildCustomZip([{ name: badName, data: 'x' }]);
    const parsed = parsePlainZip(zip);
    assert.equal(parsed.ok, false, `Expected reject for ${JSON.stringify(badName)}`);
  }
});

// 18. Symlink (S_IFLNK) entry in ZIP
test('18. rejects Unix symbolic link (S_IFLNK) entry inside ZIP', () => {
  withTempRepo((root) => {
    const manifest = makeManifest();
    const fx = writeFlutterModuleFixture(root, {
      folderManifest: manifest,
      archiveEntries: [
        { name: 'manifest.json', data: JSON.stringify(manifest) },
        { name: 'module.evc', data: makeEvc() },
        { name: 'lib/main.dart', data: '/etc/passwd', externalAttr: (0o120777 << 16) },
        { name: 'ui_ir.json', data: '{}' }
      ]
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /Symbolic link/i);
  });
});

// 19. Duplicate entry in ZIP
test('19. rejects duplicate entry names inside ZIP', () => {
  withTempRepo((root) => {
    const manifest = makeManifest();
    const fx = writeFlutterModuleFixture(root, {
      folderManifest: manifest,
      archiveEntries: [
        { name: 'manifest.json', data: JSON.stringify(manifest) },
        { name: 'manifest.json', data: JSON.stringify(manifest) },
        { name: 'module.evc', data: makeEvc() },
        { name: 'lib/main.dart', data: 'void main() {}' },
        { name: 'ui_ir.json', data: '{}' }
      ]
    });
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'external-dev' });
    assert.equal(res.ok, false);
    assert.equal(res.decision, 'reject');
    assert.match(res.errors.join('\n'), /Duplicate ZIP entry/i);
  });
});

// 20. ZIP bomb (entry count & uncompressed total cap)
test('20. rejects ZIP bomb exceeding entry count or total uncompressed size cap', () => {
  const manyEntries = Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, i) => ({
    name: `f${i}.txt`,
    data: 'a',
    method: 0
  }));
  const countBombZip = buildCustomZip(manyEntries);
  const resCount = parsePlainZip(countBombZip);
  assert.equal(resCount.ok, false);
  assert.match(resCount.error, /maximum entry count/i);

  const bigZero = Buffer.alloc(2 * 1024 * 1024, 0);
  const bombZip = buildCustomZip([{ name: 'bomb.bin', data: bigZero, method: 8 }]);
  const resBytes = parsePlainZip(bombZip, { maxTotalUncompressedBytes: 512 * 1024, maxEntryUncompressedBytes: 512 * 1024 });
  assert.equal(resBytes.ok, false);
  assert.match(resBytes.error, /uncompressed size/i);
  assert.ok(MAX_TOTAL_UNCOMPRESSED_BYTES >= 64 * 1024 * 1024);
});

// 21. registry.json SHA-256 cross-check (mismatch rejects, match passes)
test('21. cross-checks registry.json sha256 when PR modifies registry.json', () => {
  withTempRepo((root) => {
    const fx = writeFlutterModuleFixture(root);
    fs.writeFileSync(
      path.join(root, 'registry.json'),
      JSON.stringify({
        modules: [{ id: 'sample-flutter', tier: 'second', sha256: '0'.repeat(64) }]
      })
    );
    const badRes = validatePr({
      changedFiles: [...fx.changedFiles, 'registry.json'],
      repoRoot: root,
      isMaintainer: true
    });
    assert.equal(badRes.ok, false);
    assert.equal(badRes.decision, 'reject');
    assert.match(badRes.errors.join('\n'), /sha256 mismatch/i);

    fs.writeFileSync(
      path.join(root, 'registry.json'),
      JSON.stringify({
        modules: [{ id: 'sample-flutter', tier: 'second', sha256: fx.sha256 }]
      })
    );
    const okRes = validatePr({
      changedFiles: [...fx.changedFiles, 'registry.json'],
      repoRoot: root,
      isMaintainer: true
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.decision, 'auto-merge');
  });
});

// 22. Maintainer auto-merge on valid second/*.flutter.BDM
test('22. maintainer (hiJiwho) auto-merges valid second/*.flutter.BDM', () => {
  withTempRepo((root) => {
    const fx = writeFlutterModuleFixture(root);
    const res = validatePr({ changedFiles: fx.changedFiles, repoRoot: root, author: 'hiJiwho' });
    assert.equal(res.ok, true);
    assert.equal(res.decision, 'auto-merge');
    assert.equal(res.autoMerge, true);
    assert.equal(res.isMaintainer, true);
    assert.equal(res.modules[0].archiveSha256, fx.sha256);
  });
});

// 23. Regression: existing second/pdf-pen & second/timer-web (.web.BDM)
test('23. regression: existing second/pdf-pen and second/timer-web (.web.BDM) still pass as review', () => {
  const res = validatePr({
    changedFiles: [
      'second/pdf-pen/manifest.json',
      'second/pdf-pen.web.BDM',
      'second/timer-web/manifest.json',
      'second/timer-web.web.BDM'
    ],
    repoRoot: REPO_ROOT,
    author: 'community-user'
  });
  assert.equal(res.ok, true);
  assert.equal(res.decision, 'review');
  assert.equal(res.autoMerge, false);
  assert.deepEqual(res.labels, ['needs-review']);
  assert.equal(res.modules.length, 2);
});

// 24. Regression: third tier safe permissions auto-merge
test('24. regression: third/pomodoro-timer with safe local permissions auto-merges for external author', () => {
  const res = validatePr({
    changedFiles: ['third/pomodoro-timer/manifest.json', 'third/pomodoro-timer.web.BDM'],
    repoRoot: REPO_ROOT,
    author: 'community-user'
  });
  assert.equal(res.ok, true);
  assert.equal(res.decision, 'auto-merge');
  assert.equal(res.autoMerge, true);
  assert.deepEqual(res.labels, []);
});
