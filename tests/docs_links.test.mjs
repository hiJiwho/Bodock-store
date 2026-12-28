import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const html = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'index.html'), 'utf8');

test('docs/index.html: sdk.bodock.753210.xyz 안내 링크는 라이브 사이트(https://sdk.bodock.753210.xyz/)를 가리킨다', () => {
  // sdk.bodock.753210.xyz 는 2026-12-28 17:13 KST 라이브 전환 (HTTP 200, Let's Encrypt TLS SAN 일치).
  // → 정식 안내 사이트 루트로만 연결하고, 스크립트 src 로는 쓰지 않는다.
  //   (SDK 스크립트는 https://bodock.753210.xyz/sdk/bodock-sdk.js 에서 제공)
  const sdkHrefs = html.match(/href\s*=\s*["']https?:\/\/sdk\.bodock\.753210\.xyz[^"']*["']/gi) ?? [];
  assert.ok(sdkHrefs.length >= 2, 'SDK 안내 사이트 링크가 버튼과 본문에 있어야 한다');
  for (const href of sdkHrefs) {
    assert.match(href, /^href\s*=\s*["']https:\/\/sdk\.bodock\.753210\.xyz\/["']$/i, `SDK 안내 링크는 https://sdk.bodock.753210.xyz/ 여야 한다: ${href}`);
  }
  assert.equal(/src\s*=\s*["']https?:\/\/sdk\.bodock\.753210\.xyz/i.test(html), false, 'sdk.bodock.753210.xyz 스크립트 src 금지');
});

test('docs/index.html: "준비 중" 안내가 남아 있지 않고 SDK 관련 링크는 살아 있는 대상(라이브 200)을 가리킨다', () => {
  assert.equal(html.includes('준비 중'), false, '"준비 중" 문구가 남아 있지 않아야 한다');
  // SDK 스크립트 예시는 bodock.753210.xyz/sdk/bodock-sdk.js (라이브 200, v2.0.0)
  assert.ok(html.includes('src="https://bodock.753210.xyz/sdk/bodock-sdk.js"'), 'script example must use the live SDK URL');
  // SDK 문서/소스는 GitHub의 실제 SDK 폴더 (라이브 200)
  assert.ok(html.includes('https://github.com/hiJiwho/Bodock/tree/main/sdk/bodock-sdk'), 'SDK folder link');
});
