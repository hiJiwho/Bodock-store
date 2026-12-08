# Bo-dock Store (4-Tier 공식 모듈 스토어 & 개발자 가이드)

> **라이브 스토어**: [https://hijiwho.github.io/Bodock-store/](https://hijiwho.github.io/Bodock-store/)  
> **Schema v3 레지스트리**: `https://hijiwho.github.io/Bodock-store/registry.json`  
> **NPM SDK**: `npx bodock-sdk init / dev / validate / pack`

---

## 1. Bo-dock 4-Tier 모듈 아키텍처

| 티어 (`tier`) | 포맷 | 관리 주체 | 홈 위젯 (`widget`) | PR 심사 정책 (`store-pr-bot`) |
| :--- | :--- | :--- | :---: | :--- |
| **`system`** | `.sys.BDM` | 공식 (`Bodock-sysmod`) | **금지 (`false`)** | 외부 PR **자동 반려 (REJECT)** |
| **`first`** | `.flutter.BDM` | 공식 (`Bodock-firstmod`) | 지원 | 외부 PR **자동 반려 (REJECT)** |
| **`second`** | `.flutter.BDM` | 외부 커뮤니티 (Flutter) | 지원 | 특권 권한 반려 · **항상 `needs-maintainer-review`** (자동 머지 불가) |
| **`third`** | `.web.BDM` | 외부 커뮤니티 (HTML5/URL) | 지원 | 특권 권한 반려 · 안전 권한만 사용 시 **자동 머지** · API 권한 요청 시 `needs-maintainer-review` |

---

## 2. NPM `bodock-sdk` 빠른 시작 (Tier-3 웹 모듈)

```bash
# 1. 접두사 없는 고유 ID로 새 모듈 생성
npx bodock-sdk init pomodoro-timer --type=html --name="포모도로 교실 타이머"

# 2. 로컬 핫 리로드 & 위젯 프리뷰 서버 실행
npx bodock-sdk dev ./pomodoro-timer

# 3. 4-Tier 매니페스트·권한·위젯 스펙 검증
npx bodock-sdk validate ./pomodoro-timer

# 4. .web.BDM 번들 패키징 및 SHA-256 생성
npx bodock-sdk pack ./pomodoro-timer
```

---

## 3. 권한 매트릭스 및 PR 자동 심사

- **안전 로컬 권한 (Tier-3 자동 머지)**: `storage`, `theme`, `toast` (또는 빈 배열 `[]`)
- **공개 API 권한 (`needs-maintainer-review`)**: `school`, `neis`, `timetable`, `kv`
- **금지된 특권 권한 (즉시 반려 REJECT)**: `auth`, `cloud-core`, `class-messaging`, `os.*`, `sys.*`, `sys-*`, `store.ab`, `pen.engine`, `webview`, `fs`, `net`, `zip`, `crypto`, `ipc`

PR은 `scripts/validate_pr.mjs`와 `.github/workflows/store-pr-bot.yml`로 자동 검증되며, 머지 후 `node scripts/build_registry.js`가 Schema v3 `registry.json`과 `docs/registry.json`을 동기화합니다.
