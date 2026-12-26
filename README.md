# Bo-dock Store (4-Tier 공식 모듈 스토어 & 개발자 가이드)

> **라이브 스토어**: [https://store.bodock.753210.xyz/](https://store.bodock.753210.xyz/) (기존 미러: https://hijiwho.github.io/Bodock-store/)  
> **Schema v3 레지스트리**: `https://store.bodock.753210.xyz/registry.json`  
> **NPM SDK**: `npx bodock-sdk init / dev / validate / pack`

---

## 1. Bo-dock 4-Tier 모듈 아키텍처

| 티어 (`tier`) | 포맷 | 관리 주체 | 홈 위젯 (`widget`) | PR 심사 정책 (`store-pr-bot`) |
| :--- | :--- | :--- | :---: | :--- |
| **`system`** | `.sys.BDM` | 공식 (`Bodock-sysmod`) | **금지 (`false`)** | 외부 PR **관리자 검수 필요** (자동 머지 불가) |
| **`first`** | `.flutter.BDM` | 공식 (`Bodock-firstmod`) | 지원 | 외부 PR **관리자 검수 필요** (자동 머지 불가) |
| **`second`** | `.flutter.BDM` | 외부 커뮤니티 (Flutter) | 지원 | **항상 `needs-review`** (자동 머지 불가) |
| **`third`** | `.web.BDM` | 외부 커뮤니티 (HTML5/URL) | 지원 | 안전 권한만 사용 시 **자동 머지** · API·특권 권한 요청 시 `needs-review` |
| **(작성자 `hiJiwho`)** | 모든 티어 | 저장소 소유자 | 지원 | 티어·권한과 무관하게 **즉시 자동 머지** |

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
- **공개 API 권한 (`needs-review`)**: `school`, `neis`, `timetable`, `kv`
- **금지된 특권 권한 (`needs-review`, 자동 머지 불가)**: `auth`, `cloud-core`, `class-messaging`, `os.*`, `sys.*`, `sys-*`, `store.ab`, `pen.engine`, `webview`, `fs`, `net`, `zip`, `crypto`, `ipc`

### PR 자동 판정 규칙

1. **작성자가 `hiJiwho`(저장소 소유자)** → 티어·권한과 무관하게 즉시 자동 머지(squash).
2. **다른 사람의 PR · `third` 티어 · 안전 권한만 사용(API 미사용)** → 자동 머지(squash).
3. **다른 사람의 PR · `third` 티어지만 API 또는 특권 권한 사용** → 자동 머지 금지, `needs-review` 라벨과 사유 코멘트 후 관리자 검수 대기.
4. **다른 사람의 PR · `second` 티어 및 그 외 비-third 티어** → 자동 머지 금지, `needs-review` 라벨과 사유 코멘트 후 관리자 검수 대기.
5. 스키마 오류(잘못된 manifest, 경로 위반, 외부 PR의 `required: true`, system 티어 위젯 등)는 `validation-failed` 라벨과 함께 반려(`reject`)됩니다.

### 워크플로 구조 (2026-12-02 GitHub `pull_request_target` 기본 차단 대응)

- `.github/workflows/store-pr-validator.yml` — `pull_request`(읽기 전용, `contents: read`)로 실행되는 참고용 1단계 검증. 포크 PR의 코드를 실행할 수 있지만 토큰이 읽기 전용이고 시크릿이 없습니다.
- `.github/workflows/store-pr-bot.yml` — 1단계 완료 후 `workflow_run`으로 기본 브랜치에서 실행되는 신뢰된 2단계 봇. 항상 기본 브랜치의 `scripts/validate_pr.mjs`를 사용하고, PR의 변경 파일은 REST API로 **데이터로만** 읽습니다. 시크릿을 쓰지 않으며 `GITHUB_TOKEN`의 쓰기 권한(`contents`/`pull-requests`/`issues: write`)은 이 워크플로에만 있습니다.
- 판정 결과(작성자·티어·권한 목록·자동 머지 여부·사유)는 PR 코멘트로 남고, 자동 머지는 squash merge로 수행됩니다. 검수 필요 케이스는 라벨(`needs-review`)과 코멘트만 남기고 **절대 자동 머지하지 않습니다**.

머지 후 `node scripts/build_registry.js`가 Schema v3 `registry.json`과 `docs/registry.json`을 동기화합니다.
