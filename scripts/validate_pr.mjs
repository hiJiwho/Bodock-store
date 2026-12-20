#!/usr/bin/env node
/**
 * Bo-dock Store 4-Tier PR Validator (v4)
 *
 * Auto-merge / review policy
 * 1. Author is the store owner (`hiJiwho`):
 *     auto-merge immediately regardless of tier or permissions.
 * 2. External PR, only `third` tier (.web.BDM) modules, safe local permissions only
 *     (`storage`, `theme`, `toast`, or empty) -> auto-merge.
 * 3. External PR, any `third` tier module requesting API (`school`, `neis`, `timetable`, `kv`, ...)
 *     or privileged (`auth`, `fs`, `net`, `os.*`, ...) permissions -> `needs-review` (never auto-merge).
 * 4. External PR, any `second` tier (.flutter.BDM) module or any other non-third tier
 *     -> `needs-review` (never auto-merge).
 * Structural/schema violations (broken manifest, invalid path, `required: true` from an external
 * contributor, system-tier widget, missing Tier-3 entry, ...) -> `reject`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

export const MAINTAINER_LOGIN = 'hijiwho';
export const SAFE_LOCAL_PERMISSIONS = new Set(['storage', 'theme', 'toast']);
const ID_REGEX = /^[a-z0-9][a-z0-9-]{1,63}$/;
const RESERVED_PREFIXES = ['sys-', 'mod-'];
const SEMVER_REGEX = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const VALID_TIERS = new Set(['system', 'first', 'second', 'third']);
const VALID_MODES = new Set(['classroom', 'teacher', 'student', 'class']);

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
  const touchedModules = new Map(); // key: `${tier}/${modId}` -> { tierDir, modId }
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
        touchedModules.set(`${top}/${parts[1]}`, { tierDir: top, modId: parts[1] });
      } else if (!maintainer) {
        errors.push(`Invalid file path under \`${top}/\`: \`${filename}\`. Expected \`${top}/<module-id>/...\`.`);
      }
      continue;
    }

    if (top === 'second' || top === 'third') {
      if (parts.length >= 3) {
        touchedModules.set(`${top}/${parts[1]}`, { tierDir: top, modId: parts[1] });
      } else if (parts.length === 2 && (parts[1].endsWith('.web.BDM') || parts[1].endsWith('.flutter.BDM'))) {
        // Standalone packed archive alongside folder is allowed if its folder is also present
        const baseId = parts[1].replace(/\.(web|flutter)\.BDM$/, '');
        touchedModules.set(`${top}/${baseId}`, { tierDir: top, modId: baseId });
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

  for (const { tierDir, modId } of touchedModules.values()) {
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

    if (tier === 'second' || tier === 'third') {
      for (const perm of perms) {
        if (typeof perm !== 'string') {
          errors.push(`${label}: Every permission must be a string.`);
          break;
        }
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

    inspectedModules.push({
      id: manifest.id,
      tier,
      version: manifest.version,
      permissions: perms,
      hasWidget: tier !== 'system' && Boolean((manifest.widget && manifest.widget.enabled === true) || (Array.isArray(manifest.widgets) && manifest.widgets.length > 0))
    });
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
