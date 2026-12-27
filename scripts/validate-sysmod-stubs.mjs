#!/usr/bin/env node
/**
 * Bo-dock Store — System Module Stub Transparency Gate (Track 74)
 *
 * Node 22, zero dependencies (node: built-ins only).
 *
 * Why: the 14 required tier:system .sys.BDM modules are placeholder stubs today,
 * and the host kernel (Bodock L0 services, guarded by R57d) serves the real
 * behavior. This gate makes that state explicit and keeps it that way:
 *
 *   1. registry.json / docs/registry.json schema v3 consistency (mirror + counts)
 *   2. every tier:system module keeps all existing schema fields intact AND
 *      declares stub / stubNote / implementedByHost (additive fields only)
 *   3. system/<id>.sys.BDM exists and matches registry sha256 + sizeBytes
 *   4. non-system modules do not carry system-stub metadata
 *   5. docs/SYSMOD_STATUS.md documents every system module and its P0/P1/P2 roadmap
 *
 * Usage:
 *   node scripts/validate-sysmod-stubs.mjs [--root <repoRoot>] [--json]
 *
 * Exit code 0 = ALL PASS, 1 = validation failed, 2 = usage / IO error.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

const VALID_TIERS = ['system', 'first', 'second', 'third'];
const SHA256_RE = /^[a-f0-9]{64}$/;
const SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const STUB_METADATA_KEYS = ['stub', 'stubNote', 'implementedByHost'];
const STATUS_DOC_REL = 'docs/SYSMOD_STATUS.md';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

function readJsonFile(filePath, label, errors) {
  if (!fs.existsSync(filePath)) {
    errors.push(`${label}: file not found (${filePath})`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    errors.push(`${label}: invalid JSON (${err.message})`);
    return null;
  }
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    sizeBytes: buf.length
  };
}

function parseStubNotePriority(stubNote) {
  const m = /Roadmap:\s*(P[012])\b/.exec(stubNote || '');
  return m ? m[1] : null;
}

export function validateSysmodStubs({ root = DEFAULT_ROOT } = {}) {
  const errors = [];
  const warnings = [];
  const rootDir = path.resolve(root);

  const registryPath = path.join(rootDir, 'registry.json');
  const docsRegistryPath = path.join(rootDir, 'docs', 'registry.json');
  const statusDocPath = path.join(rootDir, STATUS_DOC_REL);

  const registry = readJsonFile(registryPath, 'registry.json', errors);
  const docsRegistry = readJsonFile(docsRegistryPath, 'docs/registry.json', errors);

  const result = {
    ok: false,
    root: rootDir,
    schemaVersion: null,
    counts: {
      modules: 0,
      system: 0,
      stubs: 0,
      implementedByHost: 0,
      nonStubSystem: 0
    },
    checks: {
      registrySchema: false,
      registryMirror: false,
      legacyFields: false,
      stubMetadata: false,
      nonSystemClean: false,
      binaryIntegrity: false,
      statusDoc: false
    },
    systemModules: [],
    errors,
    warnings
  };

  if (!registry || !docsRegistry) return result;

  // ---- 1. Registry schema v3 ------------------------------------------------
  if (!isPlainObject(registry) || registry.schemaVersion !== 3 || !Array.isArray(registry.modules)) {
    errors.push('registry.json: expected schemaVersion 3 object with a modules array');
    return result;
  }
  if (!isPlainObject(docsRegistry) || docsRegistry.schemaVersion !== 3 || !Array.isArray(docsRegistry.modules)) {
    errors.push('docs/registry.json: expected schemaVersion 3 object with a modules array');
    return result;
  }
  result.schemaVersion = registry.schemaVersion;

  const modules = registry.modules;
  result.counts.modules = modules.length;

  const actualCounts = { system: 0, first: 0, second: 0, third: 0 };
  const seenIds = new Set();
  for (const mod of modules) {
    if (!isPlainObject(mod) || typeof mod.id !== 'string' || !mod.id) {
      errors.push('registry.json: module entry without a string id');
      continue;
    }
    if (seenIds.has(mod.id)) errors.push(`registry.json: duplicate module id "${mod.id}"`);
    seenIds.add(mod.id);
    if (Object.prototype.hasOwnProperty.call(actualCounts, mod.tier)) {
      actualCounts[mod.tier] += 1;
    } else {
      errors.push(`registry.json: module "${mod.id}" has invalid tier "${mod.tier}"`);
    }
  }
  for (const tier of VALID_TIERS) {
    const declared = registry.counts && registry.counts[tier];
    if (declared !== actualCounts[tier]) {
      errors.push(`registry.json: counts.${tier}=${declared} does not match actual ${actualCounts[tier]}`);
    }
  }
  result.checks.registrySchema = errors.length === 0;

  // ---- 2. docs mirror ------------------------------------------------------
  const mirrorErrorsBefore = errors.length;
  if (!deepEqual(registry.modules, docsRegistry.modules)) {
    errors.push('docs/registry.json: modules[] differs from registry.json (mirror out of sync)');
  }
  if (!deepEqual(registry.counts, docsRegistry.counts)) {
    errors.push('docs/registry.json: counts differs from registry.json');
  }
  if (registry.bootstrapModuleId !== docsRegistry.bootstrapModuleId) {
    errors.push('docs/registry.json: bootstrapModuleId differs from registry.json');
  }
  const bootstrapMod = modules.find((m) => m && m.id === registry.bootstrapModuleId);
  if (!bootstrapMod || bootstrapMod.tier !== 'system') {
    errors.push(`registry.json: bootstrapModuleId "${registry.bootstrapModuleId}" is not a system module`);
  } else if (registry.bootstrapUrl !== bootstrapMod.url) {
    errors.push('registry.json: bootstrapUrl does not equal the bootstrap module url');
  }
  result.checks.registryMirror = errors.length === mirrorErrorsBefore;

  // ---- 3. Per-module checks ------------------------------------------------
  const systemModules = modules.filter((m) => m && m.tier === 'system');
  result.counts.system = systemModules.length;

  const statusRows = new Map(); // id -> { row, priority }
  let statusDocText = '';
  if (!fs.existsSync(statusDocPath)) {
    errors.push(`${STATUS_DOC_REL}: file not found`);
  } else {
    statusDocText = fs.readFileSync(statusDocPath, 'utf8');
    if (!statusDocText.trim()) errors.push(`${STATUS_DOC_REL}: file is empty`);
  }

  const tableLines = statusDocText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('|'));
  for (const line of tableLines) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 3) continue;
    const idMatch = /^`([a-z0-9][a-z0-9-]*)`$/.exec(cells[1]);
    if (!idMatch) continue;
    const prioMatch = /\b(P[012])\b/.exec(line);
    if (!prioMatch) continue;
    if (!statusRows.has(idMatch[1])) {
      statusRows.set(idMatch[1], { row: line, priority: prioMatch[1] });
    }
  }

  // Roadmap sections: P0 / P1 / P2 headings until the next heading.
  const roadmapSections = { P0: null, P1: null, P2: null };
  {
    const lines = statusDocText.split(/\r?\n/);
    let current = null;
    for (const line of lines) {
      const heading = /^#{2,5}\s+(.*)$/.exec(line);
      if (heading) {
        const pm = /\b(P[012])\b/.exec(heading[1]);
        current = pm ? pm[1] : null;
        if (current && roadmapSections[current] === null) roadmapSections[current] = '';
        continue;
      }
      if (current) roadmapSections[current] += `${line}\n`;
    }
  }
  for (const p of ['P0', 'P1', 'P2']) {
    if (roadmapSections[p] === null) {
      errors.push(`${STATUS_DOC_REL}: missing roadmap section heading for ${p}`);
    } else if (!roadmapSections[p].trim()) {
      errors.push(`${STATUS_DOC_REL}: roadmap section ${p} is empty`);
    }
  }

  let legacyErrors = 0;
  let stubMetaErrors = 0;
  let binaryErrors = 0;
  let docErrors = 0;

  for (const mod of systemModules) {
    const id = mod.id;
    const legacyBefore = errors.length;

    // Existing schema v3 fields that runtime parsers depend on (must stay intact).
    const requiredString = ['id', 'package', 'name', 'description', 'version', 'entryLibrary', 'url', 'sha256'];
    for (const field of requiredString) {
      if (typeof mod[field] !== 'string' || !mod[field].trim()) {
        errors.push(`system/${id}: legacy field "${field}" must be a non-empty string`);
      }
    }
    if (typeof mod.version === 'string' && !SEMVER_RE.test(mod.version)) {
      errors.push(`system/${id}: legacy field "version" is not valid SemVer (${mod.version})`);
    }
    if (mod.tier !== 'system') errors.push(`system/${id}: legacy field "tier" must be "system"`);
    if (mod.format !== 'sys.BDM') errors.push(`system/${id}: legacy field "format" must be "sys.BDM"`);
    for (const field of ['encrypted', 'required', 'hasUi', 'hasBoot']) {
      if (typeof mod[field] !== 'boolean') {
        errors.push(`system/${id}: legacy field "${field}" must be a boolean`);
      }
    }
    if (mod.hasWidget !== false) {
      errors.push(`system/${id}: legacy field "hasWidget" must be false for system tier`);
    }
    if (!Array.isArray(mod.modes) || mod.modes.length === 0) {
      errors.push(`system/${id}: legacy field "modes" must be a non-empty array`);
    }
    if (!Array.isArray(mod.permissions)) {
      errors.push(`system/${id}: legacy field "permissions" must be an array`);
    }
    if (typeof mod.url === 'string' && !mod.url.endsWith(`/system/${id}.sys.BDM`)) {
      errors.push(`system/${id}: legacy field "url" must end with "/system/${id}.sys.BDM"`);
    }
    if (typeof mod.sha256 === 'string' && !SHA256_RE.test(mod.sha256)) {
      errors.push(`system/${id}: legacy field "sha256" must be 64 lowercase hex chars`);
    }
    if (!Number.isInteger(mod.sizeBytes) || mod.sizeBytes <= 0) {
      errors.push(`system/${id}: legacy field "sizeBytes" must be a positive integer`);
    }
    if (errors.length > legacyBefore) legacyErrors += errors.length - legacyBefore;

    // Stub transparency metadata (additive fields).
    const stubBefore = errors.length;
    if (typeof mod.stub !== 'boolean') {
      errors.push(`system/${id}: missing boolean "stub" transparency field`);
    } else if (mod.stub === true) {
      if (typeof mod.stubNote !== 'string' || !mod.stubNote.trim()) {
        errors.push(`system/${id}: stub:true requires a non-empty "stubNote"`);
      }
      if (mod.implementedByHost !== true) {
        errors.push(`system/${id}: stub:true requires "implementedByHost": true`);
      }
    } else {
      if (mod.implementedByHost !== undefined && typeof mod.implementedByHost !== 'boolean') {
        errors.push(`system/${id}: "implementedByHost" must be a boolean when present`);
      }
      if (mod.stubNote !== undefined && (typeof mod.stubNote !== 'string' || !mod.stubNote.trim())) {
        errors.push(`system/${id}: "stubNote" must be a non-empty string when present`);
      }
    }
    if (mod.stub === true) {
      result.counts.stubs += 1;
      if (mod.implementedByHost === true) result.counts.implementedByHost += 1;
    } else if (mod.stub === false) {
      result.counts.nonStubSystem += 1;
    }
    if (errors.length > stubBefore) stubMetaErrors += errors.length - stubBefore;

    // Binary integrity: system/<id>.sys.BDM must match sha256 + sizeBytes.
    const binBefore = errors.length;
    const binPath = path.join(rootDir, 'system', `${id}.sys.BDM`);
    if (!fs.existsSync(binPath)) {
      errors.push(`system/${id}: binary not found at system/${id}.sys.BDM`);
    } else {
      const actual = sha256File(binPath);
      if (actual.sha256 !== mod.sha256) {
        errors.push(`system/${id}: sha256 mismatch (registry ${mod.sha256}, file ${actual.sha256})`);
      }
      if (actual.sizeBytes !== mod.sizeBytes) {
        errors.push(`system/${id}: sizeBytes mismatch (registry ${mod.sizeBytes}, file ${actual.sizeBytes})`);
      }
    }
    if (errors.length > binBefore) binaryErrors += errors.length - binBefore;

    // docs/SYSMOD_STATUS.md coverage.
    const docBefore = errors.length;
    const statusRow = statusRows.get(id);
    let priority = parseStubNotePriority(mod.stubNote);
    if (!statusRow) {
      errors.push(`${STATUS_DOC_REL}: missing status table row for \`${id}\` with P0/P1/P2 priority`);
    } else {
      priority = priority || statusRow.priority;
      if (mod.stub === true && !/(stub|스텁)/i.test(statusRow.row)) {
        errors.push(`${STATUS_DOC_REL}: status row for \`${id}\` must state it is a stub`);
      }
      if (mod.stub === false && !/(implemented|실구현|구현\s*완료)/i.test(statusRow.row)) {
        errors.push(`${STATUS_DOC_REL}: status row for \`${id}\` must state implemented status (stub:false)`);
      }
      if (mod.stub === true) {
        if (!priority) {
          errors.push(`${STATUS_DOC_REL}: no roadmap priority (P0/P1/P2) for stub \`${id}\``);
        } else if (statusRow.priority !== priority) {
          errors.push(`${STATUS_DOC_REL}: \`${id}\` priority mismatch (stubNote ${priority}, status row ${statusRow.priority})`);
        }
      }
      if (mod.stub === true && priority && roadmapSections[priority] && !roadmapSections[priority].includes(`\`${id}\``)) {
        errors.push(`${STATUS_DOC_REL}: roadmap section ${priority} does not list \`${id}\``);
      }
    }
    if (errors.length > docBefore) docErrors += errors.length - docBefore;

    result.systemModules.push({
      id,
      stub: mod.stub === true,
      implementedByHost: mod.implementedByHost === true,
      priority,
      sha256: mod.sha256,
      sizeBytes: mod.sizeBytes
    });
  }

  // ---- 4. Non-system modules must not carry system-stub metadata ----------
  const nonSysBefore = errors.length;
  for (const mod of modules) {
    if (!mod || mod.tier === 'system') continue;
    for (const key of STUB_METADATA_KEYS) {
      if (Object.prototype.hasOwnProperty.call(mod, key)) {
        errors.push(`${mod.tier}/${mod.id}: system-stub metadata field "${key}" is only allowed on tier:system modules`);
      }
    }
  }
  result.checks.nonSystemClean = errors.length === nonSysBefore;

  result.checks.legacyFields = legacyErrors === 0;
  result.checks.stubMetadata = stubMetaErrors === 0;
  result.checks.binaryIntegrity = binaryErrors === 0;
  result.checks.statusDoc = docErrors === 0 && fs.existsSync(statusDocPath);

  result.ok = errors.length === 0;
  return result;
}

function printHuman(result) {
  const status = result.ok ? 'ALL PASS' : 'FAIL';
  console.log(`[${status}] sysmod stub transparency gate — ${result.counts.system} system modules (${result.counts.stubs} stub, ${result.counts.implementedByHost} implementedByHost)`);
  console.log(`  registry.json + docs/registry.json: schema v${result.schemaVersion}, ${result.counts.modules} modules`);
  console.log(`  checks: registrySchema=${result.checks.registrySchema} mirror=${result.checks.registryMirror} legacyFields=${result.checks.legacyFields} stubMetadata=${result.checks.stubMetadata} nonSystemClean=${result.checks.nonSystemClean} binaryIntegrity=${result.checks.binaryIntegrity} statusDoc=${result.checks.statusDoc}`);
  for (const m of result.systemModules) {
    console.log(`  - ${m.id.padEnd(16)} stub=${m.stub} implementedByHost=${m.implementedByHost} priority=${m.priority || '-'} size=${m.sizeBytes}`);
  }
  if (result.errors.length > 0) {
    console.error('Errors:');
    for (const e of result.errors) console.error(`  - ${e}`);
  }
  if (result.warnings.length > 0) {
    console.log('Warnings:');
    for (const w of result.warnings) console.log(`  - ${w}`);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const args = process.argv.slice(2);
  let root = DEFAULT_ROOT;
  let jsonOutput = false;
  let usageError = null;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--root' && args[i + 1]) {
      root = path.resolve(args[++i]);
    } else if (a.startsWith('--root=')) {
      root = path.resolve(a.slice('--root='.length));
    } else if (a === '--json') {
      jsonOutput = true;
    } else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/validate-sysmod-stubs.mjs [--root <repoRoot>] [--json]');
      process.exit(0);
    } else {
      usageError = `Unknown argument: ${a}`;
      break;
    }
  }

  if (usageError) {
    console.error(usageError);
    console.error('Usage: node scripts/validate-sysmod-stubs.mjs [--root <repoRoot>] [--json]');
    process.exit(2);
  }

  try {
    const result = validateSysmodStubs({ root });
    if (jsonOutput) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      printHuman(result);
    }
    process.exit(result.ok ? 0 : 1);
  } catch (err) {
    console.error(`validate-sysmod-stubs.mjs: ${err && err.message ? err.message : String(err)}`);
    process.exit(2);
  }
}
