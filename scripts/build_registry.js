#!/usr/bin/env node
/**
 * Bo-dock Store Schema v3 Registry Builder (4-Tier)
 *
 * Scans system/, first/, second/, third/ and generates:
 *   - registry.json
 *   - docs/registry.json
 *
 * Enforces:
 *   - Prefix-free canonical IDs
 *   - 4-tier counts (system, first, second, third)
 *   - System tier widgets strictly forbidden (hasWidget: false)
 *   - Global ID deduplication across tiers (system > first > second > third)
 *   - Ignores legacy .bdec files
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DOCS_DIR = path.join(ROOT, 'docs');
const RAW_BASE = 'https://raw.githubusercontent.com/hiJiwho/Bodock-store/main';
const PAGES_BASE = 'https://hijiwho.github.io/Bodock-store';

const TIER_CONFIGS = [
  { tier: 'system', ext: '.sys.BDM', format: 'sys.BDM', encrypted: true, defaultRequired: true },
  { tier: 'first', ext: '.flutter.BDM', format: 'flutter.BDM', encrypted: true, defaultRequired: false },
  { tier: 'second', ext: '.flutter.BDM', format: 'flutter.BDM', encrypted: false, defaultRequired: false },
  { tier: 'third', ext: '.web.BDM', format: 'web.BDM', encrypted: false, defaultRequired: false }
];

// Store card subtitles (tagline) kept for standalone modules.
// cloud-core: R51 (291e454d) fixed brand tagline mirrored from the Bodock app store.
const MODULE_TAGLINES = {
  'cloud-core': 'Google Drive · RTDB 실시간 클라우드 동기화 코어'
};

// Track 74: System-module stub transparency metadata (additive schema v3 fields).
// Every tier:system module must declare stub / stubNote / implementedByHost so the
// scripts/validate-sysmod-stubs.mjs gate can detect untracked placeholder .sys.BDM
// binaries. Existing registry fields are never renamed or removed (runtime parser
// compatibility). See docs/SYSMOD_STATUS.md for the audit and replacement roadmap.
const SYSMOD_STUB_METADATA = {
  auth: {
    stub: true,
    stubNote: 'Placeholder stub. handleIpc echoes {ok,module,method} and getSession returns {ok:true,value:null}. Real auth/session logic is implemented by the host kernel sys-auth L0 service (8 methods); R57d falls back to host. Roadmap: P0 (docs/SYSMOD_STATUS.md).',
    implementedByHost: true
  },
  'class-messaging': {
    stub: true,
    stubNote: 'Placeholder stub. handleIpc echoes; sendMealCall returns {ok:true} and getMessages returns {ok:true,value:null}. No direct L0 alias; host bridge routes class-messaging.* methods to kernel sys-rtdb. Roadmap: P1 (docs/SYSMOD_STATUS.md).',
    implementedByHost: true
  },
  'cloud-core': {
    stub: true,
    stubNote: 'Placeholder stub. handleIpc echoes; listFiles returns {ok:false,error:missing_access_token,files:[]} and getState returns {ok:true,value:null}. Real Drive/RTDB logic is implemented by host kernel sys-drive (18) + sys-rtdb (13) L0 services; R57d falls back to host. Roadmap: P0 (docs/SYSMOD_STATUS.md).',
    implementedByHost: true
  },
  'files-core': {
    stub: true,
    stubNote: 'Placeholder stub. handleIpc echoes all methods. No host L0 service for files-core (bridge fallback returns empty entries); host native file IO and package readers own the real surface. Roadmap: P2 (docs/SYSMOD_STATUS.md).',
    implementedByHost: true
  },
  neis: {
    stub: true,
    stubNote: 'Placeholder stub. handleIpc echoes plus kstDate; getMeal/getSchedule return empty lists. Real NEIS meal/schedule logic is implemented by host kernel sys-neis L0 service (4 methods); R57d falls back to host. Roadmap: P0 (docs/SYSMOD_STATUS.md).',
    implementedByHost: true
  },
  'office-overlay': {
    stub: true,
    stubNote: 'Placeholder stub. handleIpc echoes all methods. Real overlay logic is implemented by host kernel sys-ppt-overlay (3) + sys-hwp (2) L0 services; R57d falls back to host. Roadmap: P2 (docs/SYSMOD_STATUS.md).',
    implementedByHost: true
  },
  'pdf-viewer': {
    stub: true,
    stubNote: 'Placeholder stub. handleIpc echoes all methods. Real PDF open logic is implemented by host kernel sys-pdf L0 service (openPdf); R57d falls back to host. Roadmap: P2 (docs/SYSMOD_STATUS.md).',
    implementedByHost: true
  },
  'pen-tools': {
    stub: true,
    stubNote: "Placeholder stub. handleIpc echoes; onBoot contract is '[classId]dhash.pen'. No host L0 IPC handler; host BodockNativePenEngine owns the real pen surface. Roadmap: P2 (docs/SYSMOD_STATUS.md).",
    implementedByHost: true
  },
  scheduler: {
    stub: true,
    stubNote: 'Placeholder stub. handleIpc echoes all methods. No host L0 service; host kernel BellScheduleCalculator/sleep scheduler/NTP services own the real surface (bridge fallback returns an empty slot). Roadmap: P2 (docs/SYSMOD_STATUS.md).',
    implementedByHost: true
  },
  school: {
    stub: true,
    stubNote: 'Placeholder stub. handleIpc echoes and getProfile returns {ok:true,value:null}. Real profile/lookup logic is implemented by host kernel sys-school L0 service (4 methods); R57d falls back to host. Roadmap: P0 (docs/SYSMOD_STATUS.md).',
    implementedByHost: true
  },
  store: {
    stub: true,
    stubNote: "Placeholder stub. handleIpc echoes and fetchRegistry returns {ok:false,status:400,body:''}. Real catalog/update logic is implemented by host kernel sys-store L0 service (7 methods, bootstrap module); R57d falls back to host. Roadmap: P1 (docs/SYSMOD_STATUS.md).",
    implementedByHost: true
  },
  'tbp-viewer': {
    stub: true,
    stubNote: 'Placeholder stub. handleIpc echoes all methods. Real textbook viewer logic is implemented by host kernel sys-tbp L0 service (listTextbooks/openTextbook); R57d falls back to host. Roadmap: P2 (docs/SYSMOD_STATUS.md).',
    implementedByHost: true
  },
  timetable: {
    stub: true,
    stubNote: 'Placeholder stub. handleIpc echoes plus kstWeekday; getTimetable returns {ok:true,value:null}. Real Comcigan timetable logic is implemented by the host kernel host API dispatcher for sys-timetable; R57d falls back to host. Roadmap: P1 (docs/SYSMOD_STATUS.md).',
    implementedByHost: true
  },
  webview: {
    stub: true,
    stubNote: 'Placeholder stub. handleIpc echoes including buildRoot and onBoot registers 0 IPC channels. No host L0 handler; host BodockNativeWebView owns the real webview surface. Roadmap: P2 (docs/SYSMOD_STATUS.md).',
    implementedByHost: true
  }
};

function resolveSysmodStubMetadata(id, prev, manifest) {
  const preset = SYSMOD_STUB_METADATA[id];
  const candidate = preset || (manifest && (manifest.stub !== undefined || manifest.stubNote || manifest.implementedByHost !== undefined)
    ? manifest
    : prev);
  if (!candidate || typeof candidate.stub !== 'boolean') {
    throw new Error(
      `System module "${id}" is missing stub transparency metadata (stub/stubNote/implementedByHost). ` +
      'Add it to SYSMOD_STUB_METADATA in scripts/build_registry.js.'
    );
  }
  const stubNote = typeof candidate.stubNote === 'string' ? candidate.stubNote.trim() : '';
  if (candidate.stub && !stubNote) {
    throw new Error(`System module "${id}" is marked stub:true but has no stubNote.`);
  }
  return {
    stub: candidate.stub,
    ...(stubNote ? { stubNote } : {}),
    implementedByHost: candidate.implementedByHost === true
  };
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    sizeBytes: buf.length
  };
}

function toPrefixFreeId(rawId) {
  return String(rawId || '').replace(/^(sys|mod)-/, '');
}

function loadExistingRegistryIndex() {
  const index = new Map();
  const regPath = path.join(ROOT, 'registry.json');
  if (!fs.existsSync(regPath)) return index;
  try {
    const prev = JSON.parse(fs.readFileSync(regPath, 'utf8'));
    if (Array.isArray(prev.modules)) {
      for (const m of prev.modules) {
        if (m && m.id) {
          index.set(m.id, m);
          index.set(toPrefixFreeId(m.id), m);
        }
        if (m && m.url) {
          const base = path.basename(m.url);
          index.set(base, m);
        }
      }
    }
  } catch (_) {}
  return index;
}

function detectFormatFromFile(fileName, fallbackFormat) {
  if (fileName.endsWith('.sys.BDM')) return 'sys.BDM';
  if (fileName.endsWith('.flutter.BDM')) return 'flutter.BDM';
  if (fileName.endsWith('.web.BDM')) return 'web.BDM';
  return fallbackFormat;
}

function scanTier(cfg, prevIndex) {
  const tierDir = path.join(ROOT, cfg.tier);
  if (!fs.existsSync(tierDir)) return [];

  const entries = fs.readdirSync(tierDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));

  const byId = new Map();

  // Pass 1: Source directories with manifest.json
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const modDir = path.join(tierDir, entry.name);
    const manifestPath = path.join(modDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) continue;

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const id = toPrefixFreeId(manifest.id || entry.name);

    if (
      cfg.tier === 'system' &&
      (manifest.hasWidget === true ||
        (manifest.widget && manifest.widget.enabled === true) ||
        (Array.isArray(manifest.widgets) && manifest.widgets.length > 0))
    ) {
      throw new Error(`System tier module "${id}" cannot enable Home Screen Widgets (hasWidget must be false).`);
    }

    // Look for packed archive alongside folder (<tier>/<id>.<ext> or <tier>/<entry.name>.<ext>)
    const candidateFiles = [
      `${id}${cfg.ext}`,
      `${entry.name}${cfg.ext}`,
      `${id}.web.BDM`,
      `${entry.name}.web.BDM`,
      `${id}.flutter.BDM`,
      `${entry.name}.flutter.BDM`
    ];
    let archiveName = null;
    for (const f of candidateFiles) {
      if (fs.existsSync(path.join(tierDir, f))) {
        archiveName = f;
        break;
      }
    }

    const format = archiveName
      ? detectFormatFromFile(archiveName, manifest.format || cfg.format)
      : (manifest.format || cfg.format);

    const hasWidget = cfg.tier === 'system'
      ? false
      : Boolean((manifest.widget && manifest.widget.enabled === true) || (Array.isArray(manifest.widgets) && manifest.widgets.length > 0));

    const item = {
      id,
      name: manifest.name || id,
      ...(manifest.tagline ? { tagline: manifest.tagline } : {}),
      description: manifest.description || '',
      version: manifest.version || '1.0.0',
      tier: cfg.tier,
      format,
      encrypted: typeof manifest.encrypted === 'boolean' ? manifest.encrypted : cfg.encrypted,
      required: cfg.tier === 'system' ? true : Boolean(manifest.required),
      modes: Array.isArray(manifest.modes)
        ? manifest.modes
        : (Array.isArray(manifest.roles) ? manifest.roles : ['classroom', 'teacher']),
      ...(manifest.category ? { category: manifest.category } : {}),
      ...(manifest.entry ? { entry: manifest.entry } : {}),
      ...(manifest.url && String(manifest.url).startsWith('https://') ? { launchUrl: manifest.url } : {}),
      ...(manifest.icon ? { icon: manifest.icon } : {}),
      ...(manifest.accentColor ? { accentColor: manifest.accentColor } : {}),
      ...(manifest.developer ? { developer: manifest.developer } : {}),
      ...(manifest.presentation ? { presentation: manifest.presentation } : {}),
      permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
      hasWidget,
      ...(hasWidget && manifest.widget ? { widget: manifest.widget } : {}),
      ...(hasWidget && Array.isArray(manifest.widgets) && manifest.widgets.length > 0 ? { widgets: manifest.widgets } : {}),
      url: archiveName
        ? `${RAW_BASE}/${cfg.tier}/${archiveName}`
        : `${PAGES_BASE}/${cfg.tier}/${entry.name}/${manifest.entry || 'index.html'}`
    };

    if (archiveName) {
      const { sha256, sizeBytes } = sha256File(path.join(tierDir, archiveName));
      item.sha256 = sha256;
      item.sizeBytes = sizeBytes;
    }

    if (cfg.tier === 'system') {
      Object.assign(item, resolveSysmodStubMetadata(id, prevIndex.get(id) || {}, manifest));
    }

    byId.set(id, item);
  }

  // Pass 2: Standalone packed .BDM binaries without a source folder
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name.endsWith('.bdec')) continue; // Explicitly skip legacy .bdec
    if (!entry.name.endsWith('.BDM')) continue;

    const rawBase = entry.name.replace(/\.(sys|flutter|web)\.BDM$/, '');
    const id = toPrefixFreeId(rawBase);
    if (byId.has(id)) continue;

    const prev = prevIndex.get(entry.name) || prevIndex.get(rawBase) || prevIndex.get(id) || {};
    const filePath = path.join(tierDir, entry.name);
    const { sha256, sizeBytes } = sha256File(filePath);
    const format = detectFormatFromFile(entry.name, cfg.format);

    const hasWidgetsArr = Array.isArray(prev.widgets) && prev.widgets.length > 0;
    const hasWidget = cfg.tier === 'system'
      ? false
      : Boolean(prev.hasWidget || (prev.widget && prev.widget.enabled === true) || hasWidgetsArr);

    const tagline = MODULE_TAGLINES[id] || prev.tagline;

    const item = {
      id,
      ...(prev.package ? { package: prev.package } : {}),
      name: prev.name || id,
      ...(tagline ? { tagline } : {}),
      description: prev.description || '',
      version: prev.version || '2.0.0',
      tier: cfg.tier,
      format,
      encrypted: typeof prev.encrypted === 'boolean' ? prev.encrypted : cfg.encrypted,
      required: cfg.tier === 'system' ? true : Boolean(prev.required ?? cfg.defaultRequired),
      modes: Array.isArray(prev.modes) ? prev.modes : ['classroom', 'teacher'],
      ...(prev.entryLibrary ? { entryLibrary: prev.entryLibrary } : {}),
      ...(typeof prev.hasUi === 'boolean' ? { hasUi: prev.hasUi } : {}),
      ...(typeof prev.hasBoot === 'boolean' ? { hasBoot: prev.hasBoot } : {}),
      hasWidget,
      ...(hasWidget && prev.widget ? { widget: prev.widget } : {}),
      ...(hasWidget && hasWidgetsArr ? { widgets: prev.widgets } : {}),
      permissions: Array.isArray(prev.permissions) ? prev.permissions : [],
      url: `${RAW_BASE}/${cfg.tier}/${entry.name}`,
      sha256,
      sizeBytes,
      ...(cfg.tier === 'system' ? resolveSysmodStubMetadata(id, prev, null) : {})
    };

    byId.set(id, item);
  }

  return Array.from(byId.values()).sort((a, b) => a.id.localeCompare(b.id));
}

function build() {
  const prevIndex = loadExistingRegistryIndex();
  const modules = [];
  const seenIds = new Set();
  const counts = { system: 0, first: 0, second: 0, third: 0 };

  for (const cfg of TIER_CONFIGS) {
    const tierModules = scanTier(cfg, prevIndex);
    const uniqueTierModules = [];
    for (const mod of tierModules) {
      if (seenIds.has(mod.id)) {
        console.warn(
          `Skipping duplicate module id "${mod.id}" in tier "${cfg.tier}" (kept higher-priority tier)`
        );
        continue;
      }
      seenIds.add(mod.id);
      uniqueTierModules.push(mod);
    }
    counts[cfg.tier] = uniqueTierModules.length;
    modules.push(...uniqueTierModules);
  }

  const bootstrap =
    modules.find((m) => m.tier === 'system' && m.id === 'store') ||
    modules.find((m) => m.tier === 'system' && m.id === 'sys-store') ||
    null;

  const registry = {
    schemaVersion: 3,
    platform: 'Bo-dock Store',
    generatedAt: new Date().toISOString(),
    storeUrl: `${PAGES_BASE}/`,
    portalUrl: 'https://bodock.web.app',
    bootstrapModuleId: bootstrap ? bootstrap.id : 'store',
    bootstrapUrl: bootstrap ? bootstrap.url : `${RAW_BASE}/system/store.sys.BDM`,
    counts,
    modules
  };

  const json = JSON.stringify(registry, null, 2) + '\n';
  fs.mkdirSync(DOCS_DIR, { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'registry.json'), json, 'utf8');
  fs.writeFileSync(path.join(DOCS_DIR, 'registry.json'), json, 'utf8');

  console.log(
    `Built Bo-dock Store schema v3 registry (${modules.length} modules: system=${counts.system}, first=${counts.first}, second=${counts.second}, third=${counts.third}) -> registry.json & docs/registry.json`
  );
}

build();
