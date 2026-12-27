# Bo-dock 시스템 모듈(.sys.BDM) 스텁 투명성 현황

> 기준 스냅샷: `hiJiwho/Bodock-store` `main` `63dac7cb18461acdec87377cd9b54c96428f5ebf` (2026-12-27T14:41:50Z)
> 대상: `registry.json` 의 **`tier:system` · `format:sys.BDM` · `required:true` 14개 전 모듈**
> 근거: 트랙 73 `.sys.BDM` 전수 감사(실제 공개 바이너리 14개 BDEC 복호화·실행 실측, 호스트 L0 63개 서비스×메서드 매트릭스)
> 이 문서는 **투명성 안내**이며, `.sys.BDM` 바이너리 자체는 아직 변경하지 않았습니다.

---

## 1. 투명성 메타데이터 (registry schema v3 추가 필드)

`registry.json` / `docs/registry.json` 의 모든 `tier:system` 모듈에는 아래 **추가(가산) 필드**가 명시됩니다. 기존 필수 필드(`id`, `package`, `name`, `description`, `version`, `tier`, `format`, `encrypted`, `required`, `modes`, `entryLibrary`, `hasUi`, `hasBoot`, `hasWidget`, `permissions`, `url`, `sha256`, `sizeBytes`)는 이름·타입·값을 **변경하거나 삭제하지 않았습니다** — 보독 런타임 파서 호환성을 유지합니다.

| 필드 | 타입 | 의미 |
| --- | --- | --- |
| `stub` | boolean | `true` = 이 스토어 `.sys.BDM` 바이너리는 자리표시자 스텁(실동작 코드 경로 없음). 실제 구현이 들어오면 `false` 로 전환합니다. |
| `stubNote` | string | 해당 스텁의 실측 `handleIpc` 계약(echo/null/빈 목록 등)과 호스트 측 실제 구현 경로, 교체 우선순위(P0/P1/P2) 요약. `stub:true` 이면 필수. |
| `implementedByHost` | boolean | `true` = 현재 사용자에게 동작하는 구현(또는 대체 경로)은 **Bodock 호스트 커널**이 제공한다는 뜻 — L0 IPC 서비스(`sys-*`), 호스트 API 디스패처, 네이티브 엔진(`BodockNativePenEngine`, `BodockNativeWebView`), 호스트 서비스(`BellScheduleCalculator` 등) 또는 브리지 라우팅(`class-messaging.*` → `sys-rtdb`). |

- `tier:system` 이 아닌 모듈(`first`/`second`/`third`)에는 이 세 필드를 붙이지 않습니다.
- 빌더(`scripts/build_registry.js`)의 `SYSMOD_STUB_METADATA` 가 메타데이터의 소스이며, 새 시스템 모듈에 메타데이터가 없으면 빌드가 실패합니다.
- 검증 게이트: `node scripts/validate-sysmod-stubs.mjs` (Node 22, 의존성 0). CI(`pages.yml`)에서 레지스트리 빌드 직후 실행되어, 메타데이터가 빠지거나 문서와 어긋나면 배포를 막습니다.

### 호스트 R57d 가드와의 관계

보독 커널 R57d 는 `.sys.BDM` 이 반환한 값이 스텁 봉투(echo, `kstDate`/`kstWeekday` 메타만 있는 응답, `{ok:true,value:null}`, 빈 NEIS 시간표 등)이면 내장 L0 핸들러로 낙하합니다. 따라서 현재 14개 스텁이 실제 기능을 가로채지 못하지만, **레지스트리에 스텁 표기가 없으면 CI·소비자가 이를 알 수 없으므로** 이 문서와 메타데이터·게이트로 명시합니다.

---

## 2. 14개 시스템 모듈 전수 현황

| 모듈 ID | 역할 | 스텁 상태 | `implementedByHost` | 호스트 실제 경로 (L0 / 네이티브) | 실측 `handleIpc` 비-echo 계약 | 교체 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| `auth` | 교사 Google OAuth, 세션 KV, OTP/QR 페어링 | `stub: true` (자리표시자) | `true` | 커널 `sys-auth` L0 (8 메서드) | `getSession` → `{"ok":true,"value":null}` | **P0** |
| `class-messaging` | 학급 메시지·급식 호출(RTDB) | `stub: true` (자리표시자) | `true` | L0 별칭 없음 · 브리지 `class-messaging.*` → 커널 `sys-rtdb` | `sendMealCall` → `{"ok":true}` · `getMessages` → `{"ok":true,"value":null}` | **P1** |
| `cloud-core` | Google Drive v3 + Firebase RTDB 코어 | `stub: true` (자리표시자) | `true` | 커널 `sys-drive` L0 (18) + `sys-rtdb` L0 (13) | `listFiles` → `{"ok":false,"error":"missing_access_token","files":[]}` · `getState` → `{"ok":true,"value":null}` | **P0** |
| `files-core` | 로컬/USB 스캐너, `.bstTBP`/`.pen` 파서 | `stub: true` (자리표시자) | `true` | L0 핸들러 없음 (브리지 폴백 `entries:[]`) · 호스트 네이티브 파일 IO/패키지 리더가 실제 표면 | 모든 메서드 echo | **P2** |
| `neis` | NEIS 급식·학사일정 Open API | `stub: true` (자리표시자) | `true` | 커널 `sys-neis` L0 (4) | echo + `kstDate` · `getMeal` → 빈 `dishes` · `getSchedule` → 빈 `events` | **P0** |
| `office-overlay` | Windows PPT/HWP 오버레이 | `stub: true` (자리표시자) | `true` | 커널 `sys-ppt-overlay` L0 (3) + `sys-hwp` L0 (2) | 모든 메서드 echo | **P2** |
| `pdf-viewer` | PDF 뷰어·`.file.pen` 주석 | `stub: true` (자리표시자) | `true` | 커널 `sys-pdf` L0 (`openPdf`) | 모든 메서드 echo | **P2** |
| `pen-tools` | 판서 도구·주석 컨트롤러 | `stub: true` (자리표시자) | `true` | L0 핸들러 없음 · 호스트 `BodockNativePenEngine` 이 실제 판서 표면 | echo · `onBoot` `contract:"[classId]dhash.pen"` | **P2** |
| `scheduler` | 교시·벨 스케줄·NTP·절전 | `stub: true` (자리표시자) | `true` | L0 핸들러 없음 (브리지 폴백 빈 slot) · 호스트 `BellScheduleCalculator`/절전/NTP 서비스가 실제 표면 | 모든 메서드 echo | **P2** |
| `school` | 학교 프로필·TimeSettings | `stub: true` (자리표시자) | `true` | 커널 `sys-school` L0 (4) | `getProfile` → `{"ok":true,"value":null}` | **P0** |
| `store` | 스토어 카탈로그·A/B 업데이트 | `stub: true` (자리표시자) | `true` | 커널 `sys-store` L0 (7, 부트스트랩 모듈) | `fetchRegistry` → `{"ok":false,"status":400,"headers":{},"body":""}` | **P1** |
| `tbp-viewer` | `.bstTBP`·Canva 등 디지털 교과서 | `stub: true` (자리표시자) | `true` | 커널 `sys-tbp` L0 (2) | 모든 메서드 echo | **P2** |
| `timetable` | Comcigan 시간표 엔진 | `stub: true` (자리표시자) | `true` | 호스트 API 디스패처 `sys-timetable` (비-standalone) | echo + `kstWeekday` · `getTimetable` → `{"ok":true,"value":null}` | **P1** |
| `webview` | WebView·BodockSDK 브리지 | `stub: true` (자리표시자) | `true` | L0 핸들러 없음 · 호스트 `BodockNativeWebView` 가 실제 WebView 표면 | echo(`buildRoot` 포함) · `onBoot` 채널 등록 0 | **P2** |

### 내장 L0 가로채기 위험 분류 (트랙 73 실측)

- **호스트 L0 별칭 보유 9개**: `store`, `auth`, `school`, `neis`, `timetable`, `cloud-core`, `pdf-viewer`, `tbp-viewer`, `office-overlay` — R57d 가드가 없으면 내장 L0 63개 메서드를 가로챌 수 있는 모듈.
- **내장 L0 별칭 없음 5개**: `class-messaging`(브리지→`sys-rtdb`), `files-core`, `scheduler`, `pen-tools`, `webview`.
- 14개 전부 공통: `getModuleId()`/`getVersion()`(`2.0.0`)/`onBoot()`/`handleIpc()` 만 보유, 복호화 크기 766~770 KB(공통 `flutter_eval` 타입 테이블 공유), 실동작 네트워크/RTDB/Drive/NEIS/파일/OS 코드 경로 0.

---

## 3. 교체 로드맵

우선순위는 호스트 내장 L0 와의 충돌 위험·기능 중요도 기준입니다. 각 항목은 소유 저장소(`hiJiwho/Bodock-store`)에서 dart_eval `.sys.BDM` 으로 실제 구현을 넣을 때의 수용 기준을 함께 적습니다.

### P0 — 호스트 L0 가로채기 위험이 가장 큰 핵심 모듈

- `cloud-core` — RTDB `get`/`set`/`patch`/`remove`/`checkInClassroomOnce`/`listOnlineClassrooms`/`sendMealCall`/`cancelMealCall`/`sendClassMessage`/`updateClassMessagePin`/`deleteClassMessage`/`getClassTasks`/`setClassTasks` + Drive `listFiles`/`listFolder`/`uploadFile`/`uploadPen`/`uploadTbp`/`downloadFile`/`deleteFile`/`renameFile`/`ensureStandardFolders`/`saveTbpLink`/`updateTbpLink`/`deleteTbpLink`/`saveTbpState`/`loadTbpState`/`refreshToken`/`createMirroredFolder`. 수용: 숨김 교실 `?auth=<idToken>` 부착, 401 시 refresh 1회 재시도, RTDB/Drive 실왕복 통합 테스트, 실패 시 `ok:false`+`error`.
- `neis` — `getMeal`/`getMonthMeals`/`getSchedule` (+ 필요 시 `getTimetable`). 수용: 커널 `sys-neis` 와 동일 스키마(`origin:"neis"`, `dishes[]`, `meals`/`days`, `events[]`, `resultCode`), 캐시·오프라인 폴백.
- `auth` — `getSession`/`setSession`/`encodeOtp`/`decodeOtp`/`createQrPairSession`/`pollQrPairSession`/`startTeacherGoogleLogin`/`logout`. 수용: 세션 KV 스키마 동일(`authenticated`/`expired`/`session`), TOTP RFC6238·6자리 OTP·QR 세션 TTL.
- `school` — `getProfile`/`setProfile`/`lookupSchool`/`getBellSchedule`. 수용: `schoolName`/`schoolCode`/`grade`/`classNo` 프로필 스키마, 13필드 TimeSettings 직렬화.

### P1 — 스토어/시간표/메시징 (호스트 대체 경로 존재, 도메인 응답 필요)

- `store` — `listCatalog`/`checkUpdates`/`installModule`/`updateModule`/`updateAll`/`uninstallModule`/`listInstalled`. 수용: 레지스트리 schema v3 파싱, semver 비교, A/B 슬롯 설치 — 또는 스토어 로직은 커널 유지하고 모듈을 레지스트리에서 제거.
- `timetable` — `getTimetable`. 수용: `origin:"comcigan"`, `periods[]` 또는 `days[[...]]` + `grade`/`classNo`/`weekday`.
- `class-messaging` — `sendMealCall`/`cancelMealCall`/`sendClassMessage`/`getMessages`/`setMessages`. 수용: RTDB 노드 스키마(`messages/<school>/<class>/latest`, `eat_calls/...`) 동일.

### P2 — 뷰어·오버레이·네이티브 표면 (L0 별칭 없음 또는 네이티브 위임)

- `pdf-viewer` (`openPdf`), `tbp-viewer` (`listTextbooks`/`openTextbook`), `office-overlay` (`startOverlay`/`stopOverlay`/`toggleOverlay`/`openHwp`/`listHwpFiles`) — Root Bridge 네이티브 뷰어/오버레이 연동, 권한(`hasUi:true` webview 포함) 검증.
- `files-core` (디렉터리 스캐너·`.bstTBP` 파서), `scheduler` (NTP 오프셋·교시 계산), `pen-tools` (판서 스트로크), `webview` (`buildRoot()` UI) — 각 모듈 README 계약 및 브리지 권한 가드 통과.

### 구현 착수 시 체크리스트

1. `scripts/build_registry.js` 의 `SYSMOD_STUB_METADATA[id]` 를 갱신합니다: 실제 구현이 들어오면 `stub: false`, `implementedByHost: false`(호스트 위임이 남으면 `true` 유지), `stubNote` 를 실제 계약/버전으로 교체.
2. 이 문서의 해당 행에서 `stub: true` → `implemented` 로 갱신하고 로드맵 항목을 완료 처리합니다.
3. `node scripts/validate-sysmod-stubs.mjs` 로 게이트를 통과시킨 뒤 `node scripts/build_registry.js` 로 `registry.json`·`docs/registry.json` 을 재생성합니다.
4. 호스트 커널 채택 조건: 도메인 페이로드를 실제로 포함하고, 실패는 `ok:false`+`error` 로 반환해야 R57d 가드가 내장 L0 로 낙하하지 않고 이 모듈을 채택합니다.
5. `.sys.BDM` 바이너리는 `system/<id>.sys.BDM` 에서 교체하고 `sha256`/`sizeBytes` 는 빌더가 자동 갱신합니다.

---

## 4. 검증 게이트

```bash
node scripts/validate-sysmod-stubs.mjs          # 사람용 요약
node scripts/validate-sysmod-stubs.mjs --json   # CI/기계용 JSON
```

게이트가 확인하는 항목:

1. `registry.json` · `docs/registry.json` 이 schema v3 이고 `counts` 가 실제 모듈 수와 일치하며 두 미러의 `modules[]` 가 동일함.
2. 모든 `tier:system` 모듈이 기존 필수 필드를 그대로 보유하고, `stub`(boolean)·`stubNote`·`implementedByHost` 를 명시함(`stub:true` → `stubNote` 비어 있지 않음 + `implementedByHost:true`).
3. `system/<id>.sys.BDM` 파일이 존재하고 레지스트리의 `sha256`·`sizeBytes` 와 일치함 (바이너리 무결성).
4. 비시스템 모듈에는 `stub`/`stubNote`/`implementedByHost` 가 없음.
5. `docs/SYSMOD_STATUS.md` 가 14개 시스템 모듈 전부를 우선순위(P0/P1/P2)와 스텁 상태로 문서화하고, `stubNote` 의 우선순위·로드맵 섹션과 일치함.

CI: `.github/workflows/pages.yml` 의 레지스트리 빌드 직후 이 게이트를 실행하며, 실패하면 커밋·Pages 배포가 진행되지 않습니다.

---

## 5. 재현·참고

- 공개 레지스트리: `https://store.bodock.753210.xyz/registry.json` (미러 `https://hijiwho.github.io/Bodock-store/registry.json`)
- 14개 시스템 모듈 합계 크기: 10,746,539 B (10.25 MB) — 전부 BDEC 암호화(`encrypted:true`), 레지스트리 SHA-256 14/14 일치.
- 이 문서·메타데이터·게이트 추가는 **추가 전용 패치**이며 `.sys.BDM` 바이너리 변조는 0건입니다.
