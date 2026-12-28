import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const html = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'index.html'), 'utf8');

test('docs/index.html: 깨진 sdk.bodock.753210.xyz 링크가 href/src에 남아 있지 않다', () => {
  // sdk.bodock.753210.xyz 는 TLS SAN 불일치 + HTTP 404 (hiJiwho/bodock-sdk Pages 미활성)
  // → 방문자를 깨진 호스트로 보내는 href/src 가 없어야 한다. (텍스트 안내는 허용)
  assert.equal(/href\s*=\s*["']https?:\/\/sdk\.bodock\.753210\.xyz/i.test(html), false, 'broken sdk.bodock href must be removed');
  assert.equal(/src\s*=\s*["']https?:\/\/sdk\.bodock\.753210\.xyz/i.test(html), false, 'broken sdk.bodock src must be removed');
});

test('docs/index.html: SDK 대체 링크는 살아 있는 대상(라이브 200)을 가리킨다', () => {
  // SDK 스크립트 예시는 bodock.753210.xyz/sdk/bodock-sdk.js (라이브 200, v2.0.0)
  assert.ok(html.includes('src="https://bodock.753210.xyz/sdk/bodock-sdk.js"'), 'script example must use the live SDK URL');
  // SDK 문서/소스는 GitHub의 실제 SDK 폴더 (라이브 200)
  assert.ok(html.includes('https://github.com/hiJiwho/Bodock/tree/main/sdk/bodock-sdk'), 'SDK folder link');
  // 사이트 준비 중 안내 문구 유지
  assert.ok(html.includes('<code>sdk.bodock.753210.xyz</code>는 준비 중'), 'SDK site "준비 중" notice');
});
