#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MODULES_DIR = path.join(ROOT, 'modules');
const DOCS_DIR = path.join(ROOT, 'docs');
const DOCS_MODULES_DIR = path.join(DOCS_DIR, 'modules');
const BASE_URL = 'https://hijiwho.github.io/Bodock-store/modules';

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

fs.mkdirSync(DOCS_DIR, { recursive: true });
if (fs.existsSync(DOCS_MODULES_DIR)) {
  fs.rmSync(DOCS_MODULES_DIR, { recursive: true, force: true });
}
copyDir(MODULES_DIR, DOCS_MODULES_DIR);

const modules = [];
for (const entry of fs.readdirSync(MODULES_DIR, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
  if (!entry.isDirectory()) continue;
  const modDir = path.join(MODULES_DIR, entry.name);
  const manifestPath = path.join(modDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) continue;

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.layer === 'sysmod') continue; // System modules are never listed in the public store

  const item = { ...manifest };
  // Explicitly preserve roles and url for both firstmod and secondmod modules
  if (Array.isArray(manifest.roles)) {
    item.roles = [...manifest.roles];
  }
  if (typeof manifest.url === 'string' && manifest.url.length > 0) {
    item.url = manifest.url;
  }

  if (manifest.bundle) {
    item.downloadUrl = `${BASE_URL}/${entry.name}/${manifest.bundle}`;
  } else if (manifest.layer === 'secondmod') {
    if (manifest.url && String(manifest.url).startsWith('http')) {
      item.launchUrl = manifest.url;
      item.mode = 'url';
    } else {
      item.launchUrl = `${BASE_URL}/${entry.name}/${manifest.entry || 'index.html'}`;
      item.mode = 'html';
    }
  }
  modules.push(item);
}

const registry = {
  schemaVersion: 2,
  platform: 'Bo-dock Store',
  generatedAt: new Date().toISOString(),
  storeUrl: 'https://hijiwho.github.io/Bodock-store/',
  portalUrl: 'https://bodock.web.app',
  sysmodRegistryUrl: 'https://bdo.web.app/sysmod/registry.json',
  requiredFirstPartyIds: modules.filter((m) => m.layer === 'firstmod' && m.required).map((m) => m.id),
  modules,
};

fs.writeFileSync(path.join(DOCS_DIR, 'registry.json'), JSON.stringify(registry, null, 2) + '\n');
console.log(`Built Bo-dock Store registry with ${modules.length} modules -> docs/registry.json`);
