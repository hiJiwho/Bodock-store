#!/usr/bin/env node
/**
 * Bo-dock Store 4-Tier PR Validator (v5)
 *
 * Auto-merge / review policy
 * 1. Author is the store owner (`hiJiwho`):
 *     auto-merge immediately regardless of tier or permissions.
 * 2. External PR, only `third` tier (.web.BDM) modules, safe local permissions only
 *     (`storage`, `theme`, `toast`, or empty) -> auto-merge.
 * 3. External PR, any `third` tier module requesting API (`school`, `neis`, `timetable`, `kv`, ...)
 *     or privileged (`auth`, `fs`, `net`, `os.*`, ...) permissions -> `needs-review` (never auto-merge).
 * 4. External PR, any `second` tier (.flutter.BDM / .web.BDM) module or any other non-third tier
 *     -> `needs-review` (never auto-merge).
 * Structural/schema/archive violations (broken manifest, invalid path, `required: true` from an external
 * contributor, system-tier widget, missing Tier-3 entry, invalid/unsafe `.flutter.BDM` ZIP or `module.evc`,
 * SHA-256 mismatch with `registry.json`, ...) -> `reject` (fail-closed).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);

export const MAINTAINER_LOGIN = 'hijiwho';
export const SAFE_LOCAL_PERMISSIONS = new Set(['storage', 'theme', 'toast']);
const ID_REGEX = /^[a-z0-9][a-z0-9-]{1,63}$/;
const RESERVED_PREFIXES = ['sys-', 'mod-'];
const SEMVER_REGEX = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const VALID_TIERS = new Set(['system', 'first', 'second', 'third']);
const VALID_MODES = new Set(['classroom', 'teacher', 'student', 'class']);

// Fail-closed limits for plain ZIP (.flutter.BDM) inspection
export const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024; // 32 MiB
export const MAX_ZIP_ENTRIES = 512;
export const MAX_ENTRY_UNCOMPRESSED_BYTES = 32 * 1024 * 1024; // 32 MiB
export const MAX_TOTAL_UNCOMPRESSED_BYTES = 64 * 1024 * 1024; // 64 MiB

const SIG_LFH = 0x04034b50; // PK\x03\x04
const SIG_CDH = 0x02014b50; // PK\x01\x02
const SIG_EOCD = 0x06054b50; // PK\x05\x06
const SIG_ZIP64_LOCATOR = 0x07064b50; // PK\x06\x07

const MAGIC_XVC = Buffer.from([0x58, 0x56, 0x43, 0x00]); // "XVC\0" (dart_eval-0.7)
const MAGIC_BDEC = Buffer.from([0x42, 0x44, 0x45, 0x43]); // "BDEC"

const FORBIDDEN_EXACT_PERMISSIONS = new Set([
  'auth',
  'cloud-core',
  'class-messaging',
  'store.ab',
  'pen.engine',
  'webview',
  'fs',
  'net',
  'zip',
  'crypto',
  'ipc'
]);
const FORBIDDEN_PREFIXES = ['os.', 'sys.', 'sys-'];

// Pure-JS CRC-32 (IEEE 802.3) for Node 20 compatibility (zero external deps)
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function hasZip64ExtraField(buf, start, length) {
  let pos = start;
  const end = start + length;
  if (end > buf.length) return true; // malformed extra -> fail-closed
  while (pos + 4 <= end) {
    const headerId = buf.readUInt16LE(pos);
    const dataSize = buf.readUInt16LE(pos + 2);
    if (headerId === 0x0001) return true;
    pos += 4 + dataSize;
    if (pos > end) return true; // truncated extra -> fail-closed
  }
  return pos !== end;
}

function validateZipEntryName(name) {
  if (!name || name.length === 0) return 'Empty entry name.';
  if (name.includes('\0') || /[\x00-\x1f\x7f]/.test(name)) {
    return `Control character or NUL byte in ZIP entry name: \`${JSON.stringify(name)}\`.`;
  }
  if (name.includes('\\')) {
    return `Backslash is not allowed in ZIP entry name: \`${name}\`.`;
  }
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
    return `Absolute path is not allowed in ZIP entry name: \`${name}\`.`;
  }
  const stripped = name.endsWith('/') ? name.slice(0, -1) : name;
  const segments = stripped.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      return `Invalid path traversal/segment in ZIP entry name: \`${name}\`.`;
    }
  }
  return null;
}

/**
 * Strict fail-closed plain ZIP parser using only Node.js built-ins (node:zlib).
 * Rejects non-ZIP, ZIP64, encryption, data descriptors, unsupported compression,
 * symlinks (S_IFLNK), duplicate entries, path traversal/absolute/backslash/NUL,
 * LFH/CDH mismatches, CRC mismatches, and ZIP bombs.
 */
export function parsePlainZip(inputBuffer, options = {}) {
  const maxArchiveBytes = options.maxArchiveBytes ?? MAX_ARCHIVE_BYTES;
  const maxEntries = options.maxEntries ?? MAX_ZIP_ENTRIES;
  const maxEntryUncompressedBytes = options.maxEntryUncompressedBytes ?? MAX_ENTRY_UNCOMPRESSED_BYTES;
  const maxTotalUncompressedBytes = options.maxTotalUncompressedBytes ?? MAX_TOTAL_UNCOMPRESSED_BYTES;

  const buf = Buffer.isBuffer(inputBuffer) ? inputBuffer : Buffer.from(inputBuffer);
  if (buf.length < 22) {
    return { ok: false, error: 'Archive is too small to be a valid ZIP file.' };
  }
  if (buf.length > maxArchiveBytes) {
    return { ok: false, error: `Archive exceeds maximum size limit (${buf.length} > ${maxArchiveBytes} bytes).` };
  }
  if (buf.readUInt32LE(0) !== SIG_LFH) {
    return { ok: false, error: 'Archive does not start with a plain ZIP local file header signature (PK\\x03\\x04).' };
  }

  // Locate EOCD scanning backwards
  const minEocdOffset = Math.max(0, buf.length - 22 - 0xffff);
  let eocdOffset = -1;
  for (let pos = buf.length - 22; pos >= minEocdOffset; pos--) {
    if (buf.readUInt32LE(pos) === SIG_EOCD) {
      const commentLen = buf.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === buf.length) {
        eocdOffset = pos;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    return { ok: false, error: 'ZIP End of Central Directory (EOCD) record not found or trailing garbage present.' };
  }

  // Reject ZIP64 EOCD locator immediately preceding EOCD
  if (eocdOffset >= 20 && buf.readUInt32LE(eocdOffset - 20) === SIG_ZIP64_LOCATOR) {
    return { ok: false, error: 'ZIP64 archives are not allowed (ZIP64 EOCD locator detected).' };
  }

  const diskNum = buf.readUInt16LE(eocdOffset + 4);
  const cdStartDisk = buf.readUInt16LE(eocdOffset + 6);
  const diskEntries = buf.readUInt16LE(eocdOffset + 8);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (
    diskNum === 0xffff ||
    cdStartDisk === 0xffff ||
    diskEntries === 0xffff ||
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    return { ok: false, error: 'ZIP64 sentinel values detected in EOCD.' };
  }
  if (diskNum !== 0 || cdStartDisk !== 0 || diskEntries !== totalEntries) {
    return { ok: false, error: 'Multi-disk ZIP archives are not allowed.' };
  }
  if (totalEntries === 0) {
    return { ok: false, error: 'ZIP archive contains zero entries.' };
  }
  if (totalEntries > maxEntries) {
    return { ok: false, error: `ZIP archive exceeds maximum entry count (${totalEntries} > ${maxEntries}).` };
  }
  if (cdOffset + cdSize > eocdOffset) {
    return { ok: false, error: 'ZIP Central Directory bounds exceed EOCD offset.' };
  }

  const entries = new Map();
  const seenNormalized = new Set();
  let cdCursor = cdOffset;
  let declaredTotalUncompressed = 0;
  let actualTotalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cdCursor + 46 > cdOffset + cdSize) {
      return { ok: false, error: `Truncated Central Directory header at entry #${idx}.` };
    }
    if (buf.readUInt32LE(cdCursor) !== SIG_CDH) {
      return { ok: false, error: `Invalid Central Directory header signature at entry #${idx}.` };
    }

    const flags = buf.readUInt16LE(cdCursor + 8);
    const method = buf.readUInt16LE(cdCursor + 10);
    const cdCrc = buf.readUInt32LE(cdCursor + 16);
    const compSize = buf.readUInt32LE(cdCursor + 20);
    const uncompSize = buf.readUInt32LE(cdCursor + 24);
    const nameLen = buf.readUInt16LE(cdCursor + 28);
    const extraLen = buf.readUInt16LE(cdCursor + 30);
    const commentLen = buf.readUInt16LE(cdCursor + 32);
    const diskStart = buf.readUInt16LE(cdCursor + 34);
    const externalAttr = buf.readUInt32LE(cdCursor + 38);
    const lfhOffset = buf.readUInt32LE(cdCursor + 42);

    const headerEnd = cdCursor + 46 + nameLen + extraLen + commentLen;
    if (headerEnd > cdOffset + cdSize) {
      return { ok: false, error: `Central Directory entry #${idx} extends beyond CD size.` };
    }

    if ((flags & 0x0001) !== 0 || (flags & 0x0040) !== 0) {
      return { ok: false, error: `Encrypted ZIP entries are not allowed (entry #${idx}).` };
    }
    if ((flags & 0x0008) !== 0) {
      return { ok: false, error: `ZIP data descriptor flag (bit 3) is not allowed (entry #${idx}).` };
    }
    if (method !== 0 && method !== 8) {
      return { ok: false, error: `Unsupported ZIP compression method ${method} (only STORE=0 and DEFLATE=8 allowed).` };
    }
    if (
      compSize === 0xffffffff ||
      uncompSize === 0xffffffff ||
      lfhOffset === 0xffffffff ||
      diskStart === 0xffff
    ) {
      return { ok: false, error: `ZIP64 sentinel values detected in Central Directory entry #${idx}.` };
    }

    const nameStart = cdCursor + 46;
    const extraStart = nameStart + nameLen;
    if (hasZip64ExtraField(buf, extraStart, extraLen)) {
      return { ok: false, error: `ZIP64 or malformed extra field detected in Central Directory entry #${idx}.` };
    }

    const unixType = (externalAttr >>> 16) & 0o170000;
    if (unixType === 0o120000) {
      return { ok: false, error: `Symbolic link (S_IFLNK) entry is not allowed in ZIP (entry #${idx}).` };
    }

    const entryName = buf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const nameErr = validateZipEntryName(entryName);
    if (nameErr) {
      return { ok: false, error: nameErr };
    }

    const normalizedName = entryName.endsWith('/') ? entryName.slice(0, -1) : entryName;
    if (entries.has(entryName) || seenNormalized.has(normalizedName)) {
      return { ok: false, error: `Duplicate ZIP entry detected: \`${entryName}\`.` };
    }
    seenNormalized.add(normalizedName);

    if (uncompSize > maxEntryUncompressedBytes) {
      return {
        ok: false,
        error: `ZIP entry \`${entryName}\` exceeds uncompressed size limit (${uncompSize} > ${maxEntryUncompressedBytes} bytes).`
      };
    }
    declaredTotalUncompressed += uncompSize;
    if (declaredTotalUncompressed > maxTotalUncompressedBytes) {
      return {
        ok: false,
        error: `ZIP total uncompressed size exceeds limit (${declaredTotalUncompressed} > ${maxTotalUncompressedBytes} bytes).`
      };
    }

    // Validate matching Local File Header
    if (lfhOffset + 30 > cdOffset) {
      return { ok: false, error: `Local File Header offset out of bounds for \`${entryName}\`.` };
    }
    if (buf.readUInt32LE(lfhOffset) !== SIG_LFH) {
      return { ok: false, error: `Invalid Local File Header signature for \`${entryName}\`.` };
    }

    const lfhFlags = buf.readUInt16LE(lfhOffset + 6);
    const lfhMethod = buf.readUInt16LE(lfhOffset + 8);
    const lfhCrc = buf.readUInt32LE(lfhOffset + 14);
    const lfhCompSize = buf.readUInt32LE(lfhOffset + 18);
    const lfhUncompSize = buf.readUInt32LE(lfhOffset + 22);
    const lfhNameLen = buf.readUInt16LE(lfhOffset + 26);
    const lfhExtraLen = buf.readUInt16LE(lfhOffset + 28);

    if ((lfhFlags & 0x0001) !== 0 || (lfhFlags & 0x0040) !== 0) {
      return { ok: false, error: `Encrypted Local File Header is not allowed for \`${entryName}\`.` };
    }
    if ((lfhFlags & 0x0008) !== 0) {
      return { ok: false, error: `Local File Header data descriptor flag (bit 3) is not allowed for \`${entryName}\`.` };
    }
    if (lfhCompSize === 0xffffffff || lfhUncompSize === 0xffffffff) {
      return { ok: false, error: `ZIP64 sentinel values in Local File Header for \`${entryName}\`.` };
    }

    const lfhNameStart = lfhOffset + 30;
    const lfhExtraStart = lfhNameStart + lfhNameLen;
    const dataStart = lfhExtraStart + lfhExtraLen;
    const dataEnd = dataStart + compSize;

    if (dataStart > cdOffset || dataEnd > cdOffset) {
      return { ok: false, error: `Compressed data range out of bounds for \`${entryName}\`.` };
    }
    if (hasZip64ExtraField(buf, lfhExtraStart, lfhExtraLen)) {
      return { ok: false, error: `ZIP64 or malformed extra field in Local File Header for \`${entryName}\`.` };
    }

    const lfhName = buf.subarray(lfhNameStart, lfhNameStart + lfhNameLen).toString('utf8');
    if (
      lfhName !== entryName ||
      lfhMethod !== method ||
      lfhCrc !== cdCrc ||
      lfhCompSize !== compSize ||
      lfhUncompSize !== uncompSize
    ) {
      return { ok: false, error: `Local File Header does not match Central Directory for \`${entryName}\`.` };
    }

    // Extract entry payload
    const compSlice = buf.subarray(dataStart, dataEnd);
    let rawData;
    if (method === 0) {
      if (compSize !== uncompSize) {
        return { ok: false, error: `STORED entry \`${entryName}\` has mismatched compressed/uncompressed sizes.` };
      }
      rawData = Buffer.from(compSlice);
    } else {
      const remainingBudget = Math.min(maxEntryUncompressedBytes, maxTotalUncompressedBytes - actualTotalUncompressed);
      try {
        rawData = zlib.inflateRawSync(compSlice, { maxOutputLength: remainingBudget });
      } catch (err) {
        return { ok: false, error: `Failed to inflate ZIP entry \`${entryName}\` (corrupt stream or ZIP bomb): ${err.message}` };
      }
    }

    if (rawData.length !== uncompSize) {
      return {
        ok: false,
        error: `ZIP entry \`${entryName}\` inflated size (${rawData.length}) does not match header (${uncompSize}).`
      };
    }
    if (crc32(rawData) !== cdCrc) {
      return { ok: false, error: `CRC-32 mismatch for ZIP entry \`${entryName}\`.` };
    }

    actualTotalUncompressed += rawData.length;
    if (actualTotalUncompressed > maxTotalUncompressedBytes) {
      return {
        ok: false,
        error: `ZIP actual total uncompressed size exceeds limit (${actualTotalUncompressed} > ${maxTotalUncompressedBytes} bytes).`
      };
    }

    if (!entryName.endsWith('/')) {
      entries.set(entryName, rawData);
    }

    cdCursor = headerEnd;
  }

  if (cdCursor !== cdOffset + cdSize) {
    return { ok: false, error: 'ZIP Central Directory contains trailing unparsed bytes.' };
  }

  return {
    ok: true,
    entries,
    entryNames: [...entries.keys()],
    totalUncompressedBytes: actualTotalUncompressed
  };
}

function validateRegistrySha256({ repoRoot, normalizedFiles, modId, archiveSha256, label, errors }) {
  const registryPaths = [];
  if (normalizedFiles.includes('registry.json')) {
    registryPaths.push('registry.json');
  }
  if (normalizedFiles.includes('docs/registry.json')) {
    registryPaths.push('docs/registry.json');
  }
  if (registryPaths.length === 0) return;

  for (const relPath of registryPaths) {
    const fullPath = path.join(repoRoot, relPath);
    if (!fs.existsSync(fullPath)) continue;
    let reg;
    try {
      reg = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    } catch (err) {
      errors.push(`${label}: Invalid JSON in \`${relPath}\`: ${err.message}`);
      continue;
    }
    const list = Array.isArray(reg?.modules) ? reg.modules : [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      if (item.id !== modId) continue;
      if (item.tier && item.tier !== 'second') continue;
      if (typeof item.sha256 === 'string' && item.sha256.trim().length > 0) {
        const declared = item.sha256.trim().toLowerCase();
        if (declared !== archiveSha256) {
          errors.push(
            `${label}: \`${relPath}\` sha256 mismatch for \`${modId}\` (declared: \`${declared}\`, computed: \`${archiveSha256}\`).`
          );
        }
      }
    }
  }
}

function validateFlutterBdmArchive({ modId, folderManifest, repoRoot, normalizedFiles, label, errors }) {
  const relArchive = `second/${modId}.flutter.BDM`;
  const archivePath = path.join(repoRoot, 'second', `${modId}.flutter.BDM`);

  if (!fs.existsSync(archivePath)) {
    errors.push(`${label}: Missing required archive \`${relArchive}\` for \`format: "flutter.BDM"\`.`);
    return { archiveSha256: null, archiveSizeBytes: null };
  }

  let stat;
  try {
    stat = fs.lstatSync(archivePath);
  } catch (err) {
    errors.push(`${label}: Cannot inspect \`${relArchive}\`: ${err.message}`);
    return { archiveSha256: null, archiveSizeBytes: null };
  }

  if (stat.isSymbolicLink()) {
    errors.push(`${label}: Archive \`${relArchive}\` must not be a symbolic link.`);
    return { archiveSha256: null, archiveSizeBytes: null };
  }
  if (!stat.isFile()) {
    errors.push(`${label}: Archive \`${relArchive}\` must be a regular file.`);
    return { archiveSha256: null, archiveSizeBytes: null };
  }
  if (stat.size > MAX_ARCHIVE_BYTES) {
    errors.push(`${label}: Archive \`${relArchive}\` exceeds maximum size limit (${stat.size} > ${MAX_ARCHIVE_BYTES} bytes).`);
    return { archiveSha256: null, archiveSizeBytes: stat.size };
  }

  const archiveBuf = fs.readFileSync(archivePath);
  const archiveSha256 = crypto.createHash('sha256').update(archiveBuf).digest('hex');
  const archiveSizeBytes = archiveBuf.length;

  // Cross-check registry.json sha256 if PR modified registry.json
  validateRegistrySha256({ repoRoot, normalizedFiles, modId, archiveSha256, label, errors });

  const zip = parsePlainZip(archiveBuf);
  if (!zip.ok) {
    errors.push(`${label}: Invalid \`${relArchive}\` archive: ${zip.error}`);
    return { archiveSha256, archiveSizeBytes };
  }

  const { entries } = zip;

  // 1. Archive root manifest.json
  const manifestBuf = entries.get('manifest.json');
  if (!manifestBuf) {
    errors.push(`${label}: \`${relArchive}\` is missing required root \`manifest.json\`.`);
  } else {
    let archManifest;
    try {
      archManifest = JSON.parse(manifestBuf.toString('utf8'));
    } catch (err) {
      errors.push(`${label}: Invalid JSON in \`${relArchive}\` root \`manifest.json\`: ${err.message}`);
    }

    if (archManifest !== undefined) {
      if (!archManifest || typeof archManifest !== 'object' || Array.isArray(archManifest)) {
        errors.push(`${label}: \`${relArchive}\` root \`manifest.json\` must be a JSON object.`);
      } else {
        if (archManifest.tier !== 'second') {
          errors.push(`${label}: \`${relArchive}\` manifest \`tier\` must be "second" (got: \`${archManifest.tier}\`).`);
        }
        if (archManifest.format !== 'flutter.BDM') {
          errors.push(`${label}: \`${relArchive}\` manifest \`format\` must be "flutter.BDM" (got: \`${archManifest.format}\`).`);
        }
        if (archManifest.entry !== 'module.evc') {
          errors.push(`${label}: \`${relArchive}\` manifest \`entry\` must be "module.evc" (got: \`${archManifest.entry}\`).`);
        }
        if (archManifest.id !== modId) {
          errors.push(`${label}: \`${relArchive}\` archive filename base (\`${modId}\`) must match archive \`manifest.id\` (\`${archManifest.id}\`).`);
        }
        if (archManifest.id !== folderManifest.id) {
          errors.push(`${label}: \`${relArchive}\` \`manifest.id\` (\`${archManifest.id}\`) does not match folder \`manifest.id\` (\`${folderManifest.id}\`).`);
        }
        if (archManifest.version !== folderManifest.version) {
          errors.push(`${label}: \`${relArchive}\` \`manifest.version\` (\`${archManifest.version}\`) does not match folder \`manifest.version\` (\`${folderManifest.version}\`).`);
        }
      }
    }
  }

  // Folder manifest format must also match flutter.BDM when a .flutter.BDM archive is submitted
  if (folderManifest.format !== 'flutter.BDM') {
    errors.push(`${label}: Folder \`manifest.json\` \`format\` must be "flutter.BDM" when submitting \`${relArchive}\` (got: \`${folderManifest.format}\`).`);
  }

  // 2. Archive root module.evc + magic bytes (XVC\0 or BDEC)
  const evcBuf = entries.get('module.evc');
  if (!evcBuf) {
    errors.push(`${label}: \`${relArchive}\` is missing required root \`module.evc\`.`);
  } else if (evcBuf.length < 4) {
    errors.push(`${label}: \`${relArchive}\` \`module.evc\` is empty or truncated (< 4 bytes, got ${evcBuf.length} bytes).`);
  } else {
    const magic = evcBuf.subarray(0, 4);
    const isXvc = magic.equals(MAGIC_XVC);
    const isBdec = magic.equals(MAGIC_BDEC);
    if (!isXvc && !isBdec) {
      errors.push(
        `${label}: \`${relArchive}\` \`module.evc\` has invalid magic header (expected \`XVC\\0\` or \`BDEC\`, got \`${magic.toString('hex')}\`).`
      );
    }
  }

  // 3. Required root entries lib/main.dart and ui_ir.json
  if (!entries.has('lib/main.dart')) {
    errors.push(`${label}: \`${relArchive}\` is missing required \`lib/main.dart\`.`);
  }
  const uiIrBuf = entries.get('ui_ir.json');
  if (!uiIrBuf) {
    errors.push(`${label}: \`${relArchive}\` is missing required root \`ui_ir.json\`.`);
  } else {
    try {
      const parsedIr = JSON.parse(uiIrBuf.toString('utf8'));
      if (!parsedIr || typeof parsedIr !== 'object' || Array.isArray(parsedIr)) {
        errors.push(`${label}: \`${relArchive}\` \`ui_ir.json\` must be a JSON object.`);
      }
    } catch (err) {
      errors.push(`${label}: \`${relArchive}\` \`ui_ir.json\` is not valid JSON: ${err.message}`);
    }
  }

  return { archiveSha256, archiveSizeBytes };
}

export function isForbiddenPermission(perm) {
  const p = String(perm || '').trim().toLowerCase();
  if (!p) return false;
  if (FORBIDDEN_EXACT_PERMISSIONS.has(p)) return true;
  return FORBIDDEN_PREFIXES.some((prefix) => p.startsWith(prefix));
}

function validateWidgetSpec(manifest, modDir, errors, label) {
  if (manifest.tier === 'system') {
    if (
      manifest.hasWidget === true ||
      (manifest.widget && manifest.widget.enabled === true) ||
      (Array.isArray(manifest.widgets) && manifest.widgets.length > 0)
    ) {
      errors.push(`${label}: System tier modules cannot enable Home Screen Widgets ("widget.enabled" / "widgets" / "hasWidget" must be false/empty).`);
    }
    return;
  }

  if (manifest.widget !== undefined) {
    const w = manifest.widget;
    if (!w || typeof w !== 'object' || Array.isArray(w)) {
      errors.push(`${label}: "widget" must be a JSON object.`);
    } else {
      if (typeof w.enabled !== 'boolean') {
        errors.push(`${label}: "widget.enabled" must be a boolean.`);
      }
      for (const field of ['defaultSpanX', 'defaultSpanY', 'minSpanX', 'minSpanY', 'maxSpanX', 'maxSpanY']) {
        if (w[field] !== undefined && (!Number.isInteger(w[field]) || w[field] < 1 || w[field] > 6)) {
          errors.push(`${label}: "widget.${field}" must be an integer between 1 and 6.`);
        }
      }
      if (w.minSpanX && w.maxSpanX && w.minSpanX > w.maxSpanX) {
        errors.push(`${label}: "widget.minSpanX" cannot exceed "widget.maxSpanX".`);
      }
      if (w.minSpanY && w.maxSpanY && w.minSpanY > w.maxSpanY) {
        errors.push(`${label}: "widget.minSpanY" cannot exceed "widget.maxSpanY".`);
      }
      if (w.refreshSec !== undefined && (typeof w.refreshSec !== 'number' || w.refreshSec < 0)) {
        errors.push(`${label}: "widget.refreshSec" must be a non-negative number.`);
      }
      if (manifest.tier === 'third' && w.enabled === true && typeof w.entry === 'string' && w.entry.trim().length > 0 && modDir) {
        const wFileOnly = w.entry.split('?')[0];
        const entryPath = path.join(modDir, wFileOnly);
        if (!fs.existsSync(entryPath)) {
          errors.push(`${label}: Widget entry file not found: "${wFileOnly}".`);
        }
      }
    }
  }

  if (manifest.widgets !== undefined) {
    if (!Array.isArray(manifest.widgets)) {
      errors.push(`${label}: "widgets" must be an array of widget objects.`);
    } else {
      const seenIds = new Set();
      for (const item of manifest.widgets) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          errors.push(`${label}: Each entry in "widgets" must be an object.`);
          continue;
        }
        if (typeof item.id !== 'string' || !ID_REGEX.test(item.id)) {
          errors.push(`${label}: Widget "id" must be kebab-case (got: \`${item.id}\`).`);
        } else if (seenIds.has(item.id)) {
          errors.push(`${label}: Duplicate widget id \`${item.id}\` in "widgets".`);
        } else {
          seenIds.add(item.id);
        }
        if (typeof item.name !== 'string' || item.name.trim().length === 0) {
          errors.push(`${label}: Widget \`${item.id || '?'}\` requires a non-empty "name".`);
        }
        for (const field of ['defaultSpanX', 'defaultSpanY', 'minSpanX', 'minSpanY', 'maxSpanX', 'maxSpanY']) {
          if (item[field] !== undefined && (!Number.isInteger(item[field]) || item[field] < 1 || item[field] > 6)) {
            errors.push(`${label}: Widget \`${item.id || '?'}\` "${field}" must be an integer between 1 and 6.`);
          }
        }
        if (manifest.tier === 'third' && typeof item.entry === 'string' && item.entry.trim().length > 0 && modDir) {
          const wFileOnly = item.entry.split('?')[0];
          const entryPath = path.join(modDir, wFileOnly);
          if (!fs.existsSync(entryPath)) {
            errors.push(`${label}: Widget \`${item.id || '?'}\` entry file not found: "${wFileOnly}".`);
          }
        }
      }
    }
  }
}

export function validatePr({ changedFiles = [], repoRoot = process.cwd(), isMaintainer = false, author = null }) {
  const normalizedAuthor = typeof author === 'string' ? author.trim() : '';
  const maintainer = Boolean(isMaintainer) || normalizedAuthor.toLowerCase() === MAINTAINER_LOGIN;
  const errors = [];
  const reviewReasons = [];
  const touchedModules = new Map(); // key: `${tier}/${modId}` -> { tierDir, modId, hasFlutterArchiveInFiles }
  const normalizedFiles = changedFiles
    .map((f) => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '').trim())
    .filter(Boolean);

  for (const filename of normalizedFiles) {
    if (filename.endsWith('.bdec')) {
      errors.push(`Legacy ".bdec" files are no longer allowed: \`${filename}\`. Use ".web.BDM" or ".flutter.BDM".`);
      continue;
    }

    const parts = filename.split('/');
    const top = parts[0];

    if (top === 'system' || top === 'first') {
      if (parts.length >= 3) {
        const key = `${top}/${parts[1]}`;
        if (!touchedModules.has(key)) {
          touchedModules.set(key, { tierDir: top, modId: parts[1], hasFlutterArchiveInFiles: false });
        }
      } else if (!maintainer) {
        errors.push(`Invalid file path under \`${top}/\`: \`${filename}\`. Expected \`${top}/<module-id>/...\`.`);
      }
      continue;
    }

    if (top === 'second' || top === 'third') {
      if (parts.length >= 3) {
        const key = `${top}/${parts[1]}`;
        if (!touchedModules.has(key)) {
          touchedModules.set(key, { tierDir: top, modId: parts[1], hasFlutterArchiveInFiles: false });
        }
      } else if (parts.length === 2 && (parts[1].endsWith('.web.BDM') || parts[1].endsWith('.flutter.BDM'))) {
        // Standalone packed archive alongside folder is allowed if its folder is also present
        const isFlutterBdm = parts[1].endsWith('.flutter.BDM');
        const baseId = parts[1].replace(/\.(web|flutter)\.BDM$/, '');
        const key = `${top}/${baseId}`;
        const existing = touchedModules.get(key);
        touchedModules.set(key, {
          tierDir: top,
          modId: baseId,
          hasFlutterArchiveInFiles: Boolean(existing?.hasFlutterArchiveInFiles) || (top === 'second' && isFlutterBdm)
        });
      } else if (!maintainer) {
        errors.push(`Invalid file path under \`${top}/\`: \`${filename}\`. Expected \`${top}/<module-id>/...\`.`);
      }
      continue;
    }

    if (!maintainer) {
      errors.push(`External PRs may only modify files under \`second/<id>/\` or \`third/<id>/\`: \`${filename}\``);
    }
  }

  if (touchedModules.size === 0 && !maintainer && errors.length === 0) {
    errors.push('PR must include at least one module under `second/<id>/manifest.json` or `third/<id>/manifest.json`.');
  }

  const inspectedModules = [];

  for (const { tierDir, modId, hasFlutterArchiveInFiles } of touchedModules.values()) {
    const modDir = path.join(repoRoot, tierDir, modId);
    const manifestPath = path.join(modDir, 'manifest.json');
    const label = `\`${tierDir}/${modId}\``;

    if (!fs.existsSync(manifestPath)) {
      errors.push(`${label}: Missing required \`manifest.json\`.`);
      continue;
    }

    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (err) {
      errors.push(`${label}: Invalid JSON in \`manifest.json\`: ${err.message}`);
      continue;
    }

    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      errors.push(`${label}: \`manifest.json\` must be a JSON object.`);
      continue;
    }

    // ID & basic fields
    if (manifest.id !== modId) {
      errors.push(`${label}: Folder name (\`${modId}\`) must match \`manifest.id\` (\`${manifest.id}\`).`);
    }
    if (typeof manifest.id !== 'string' || !ID_REGEX.test(manifest.id)) {
      errors.push(`${label}: \`id\` must be prefix-free lowercase kebab-case (2-64 chars).`);
    } else if (RESERVED_PREFIXES.some((p) => manifest.id.startsWith(p))) {
      errors.push(`${label}: \`id\` (\`${manifest.id}\`) must not use reserved prefixes (${RESERVED_PREFIXES.join(', ')}).`);
    }
    if (typeof manifest.name !== 'string' || manifest.name.trim().length === 0) {
      errors.push(`${label}: \`name\` is required.`);
    }
    if (typeof manifest.version !== 'string' || !SEMVER_REGEX.test(manifest.version)) {
      errors.push(`${label}: \`version\` must be valid SemVer (e.g. "1.0.0").`);
    }

    // Tier validation
    const tier = manifest.tier;
    if (!VALID_TIERS.has(tier)) {
      errors.push(`${label}: \`tier\` must be one of "system", "first", "second", "third" (got: \`${tier}\`).`);
      continue;
    }
    if (tier !== tierDir) {
      errors.push(`${label}: \`manifest.tier\` (\`${tier}\`) must match directory tier (\`${tierDir}\`).`);
    }

    // Official tiers (system/first): external PRs never auto-merge, always need the maintainer's review
    if ((tier === 'system' || tier === 'first') && !maintainer) {
      reviewReasons.push(
        `${label}: Tier \`${tier}\` 는 공식 티어입니다 — 외부 PR은 자동 머지하지 않으며 @hiJiwho 검수 후에만 머지됩니다.`
      );
    }

    if (manifest.required === true && !maintainer) {
      errors.push(`${label}: External PRs cannot set \`"required": true\`.`);
    }

    // Widget spec validation (enforces system hasWidget == false)
    validateWidgetSpec(manifest, modDir, errors, label);

    // Modes validation (if provided)
    const modes = Array.isArray(manifest.modes) ? manifest.modes : manifest.roles;
    if (modes !== undefined) {
      if (!Array.isArray(modes) || modes.length === 0 || !modes.every((m) => VALID_MODES.has(m))) {
        errors.push(`${label}: \`modes\` must be a non-empty array of "classroom", "teacher", or "student".`);
      }
    }

    // Permissions check
    const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
    if (manifest.permissions !== undefined && !Array.isArray(manifest.permissions)) {
      errors.push(`${label}: \`permissions\` must be an array of strings.`);
    }

    let archiveMeta = null;

    if (tier === 'second' || tier === 'third') {
      for (const perm of perms) {
        if (typeof perm !== 'string') {
          errors.push(`${label}: Every permission must be a string.`);
          break;
        }
      }

      if (tier === 'second' && (hasFlutterArchiveInFiles || manifest.format === 'flutter.BDM')) {
        archiveMeta = validateFlutterBdmArchive({
          modId,
          folderManifest: manifest,
          repoRoot,
          normalizedFiles,
          label,
          errors
        });
      }

      if (tier === 'third') {
        // Entry / URL / archive check for Tier 3 web modules (schema, applies to everyone)
        const hasUrl = typeof manifest.url === 'string' && manifest.url.startsWith('https://');
        const entryFile = path.join(modDir, manifest.entry || 'index.html');
        const hasHtml = fs.existsSync(entryFile);
        const hasPacked = fs.existsSync(path.join(repoRoot, 'third', `${modId}.web.BDM`));
        if (!hasUrl && !hasHtml && !hasPacked) {
          errors.push(`${label}: Tier-3 module must provide \`url\` ("https://..."), an HTML entry (\`${manifest.entry || 'index.html'}\`), or \`third/${modId}.web.BDM\`.`);
        }
      }

      // The store owner's own PRs bypass tier/permission review (policy rule 1).
      if (!maintainer) {
        const apiPerms = [];
        const forbiddenPerms = [];
        for (const perm of perms) {
          if (typeof perm !== 'string') continue;
          if (isForbiddenPermission(perm)) {
            forbiddenPerms.push(perm);
          } else if (!SAFE_LOCAL_PERMISSIONS.has(perm)) {
            apiPerms.push(perm);
          }
        }

        if (tier === 'second') {
          // Tier 2 (external Flutter .flutter.BDM): ALWAYS require maintainer review, NEVER auto-merge
          reviewReasons.push(
            `${label}: Tier-2 Flutter (\`.flutter.BDM\`) 모듈은 항상 @hiJiwho 검수가 필요합니다 (자동 머지 불가).`
          );
        }

        if (apiPerms.length > 0) {
          reviewReasons.push(
            `${label}: 공개 API 권한 [${apiPerms.map((p) => `\`${p}\``).join(', ')}] 요청 — 자동 머지 불가, @hiJiwho 검수 필요.`
          );
        }
        if (forbiddenPerms.length > 0) {
          reviewReasons.push(
            `${label}: 금지된 특권 권한 [${forbiddenPerms.map((p) => `\`${p}\``).join(', ')}] 요청 — 자동 머지 불가, @hiJiwho 검수 필요.`
          );
        }
      }
    }

    const moduleRecord = {
      id: manifest.id,
      tier,
      version: manifest.version,
      permissions: perms,
      hasWidget: tier !== 'system' && Boolean((manifest.widget && manifest.widget.enabled === true) || (Array.isArray(manifest.widgets) && manifest.widgets.length > 0))
    };
    if (archiveMeta && archiveMeta.archiveSha256 !== null) {
      moduleRecord.archiveSha256 = archiveMeta.archiveSha256;
      moduleRecord.archiveSizeBytes = archiveMeta.archiveSizeBytes;
    } else if (archiveMeta && archiveMeta.archiveSizeBytes !== null) {
      moduleRecord.archiveSizeBytes = archiveMeta.archiveSizeBytes;
    }

    inspectedModules.push(moduleRecord);
  }

  const authorInfo = {
    author: normalizedAuthor || (maintainer ? MAINTAINER_LOGIN : null),
    isMaintainer: maintainer
  };

  if (errors.length > 0) {
    return {
      ok: false,
      decision: 'reject',
      autoMerge: false,
      labels: ['validation-failed'],
      errors,
      reviewReasons,
      modules: inspectedModules,
      ...authorInfo
    };
  }

  if (reviewReasons.length > 0 && !maintainer) {
    return {
      ok: true,
      decision: 'review',
      autoMerge: false,
      labels: ['needs-review'],
      errors: [],
      reviewReasons,
      modules: inspectedModules,
      ...authorInfo
    };
  }

  return {
    ok: true,
    decision: 'auto-merge',
    autoMerge: true,
    labels: [],
    errors: [],
    reviewReasons: [],
    modules: inspectedModules,
    ...authorInfo
  };
}

// --- CLI Entrypoint ---
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const args = process.argv.slice(2);
  let filesArg = '';
  let repoRoot = process.cwd();
  let isMaintainer = false;
  let author = '';
  let jsonOutput = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--files' && args[i + 1]) {
      filesArg = args[++i];
    } else if (a.startsWith('--files=')) {
      filesArg = a.slice('--files='.length);
    } else if (a === '--root' && args[i + 1]) {
      repoRoot = path.resolve(args[++i]);
    } else if (a.startsWith('--root=')) {
      repoRoot = path.resolve(a.slice('--root='.length));
    } else if (a === '--maintainer') {
      isMaintainer = true;
    } else if (a === '--author' && args[i + 1]) {
      author = args[++i];
    } else if (a.startsWith('--author=')) {
      author = a.slice('--author='.length);
    } else if (a === '--json') {
      jsonOutput = true;
    }
  }

  const changedFiles = filesArg
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const result = validatePr({ changedFiles, repoRoot, isMaintainer, author });

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`[DECISION] ${result.decision.toUpperCase()}`);
    if (result.errors.length > 0) {
      console.error('Errors:');
      for (const e of result.errors) console.error(`  - ${e}`);
    }
    if (result.reviewReasons.length > 0) {
      console.log('Review Reasons:');
      for (const r of result.reviewReasons) console.log(`  - ${r}`);
    }
  }

  process.exit(result.ok ? 0 : 1);
}
