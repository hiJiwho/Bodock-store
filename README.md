# Bo-dock Store (공식 모듈 스토어 · 서드파티 개발자 가이드)

> **라이브 스토어**: [https://hijiwho.github.io/Bodock-store/](https://hijiwho.github.io/Bodock-store/)  
> **레지스트리 JSON**: `https://hijiwho.github.io/Bodock-store/registry.json`  
> **Bo-dock 포털**: [https://bodock.web.app](https://bodock.web.app)  
> **Bo-dock SDK v1.0.0 다운로드**: [bodock-sdk-v1.0.0.zip](https://bodock.web.app/sdk/bodock-sdk-v1.0.0.zip)

이 저장소는 **Bo-dock 공식 모듈 스토어**이자, 누구나 HTML5 웹 앱 또는 URL 기반 모듈을 제작해 전 세계 Bo-dock 교실·교사·학생 환경에 배포할 수 있는 **서드파티(세컨드파티) 모듈 레지스트리**입니다.

---

## 1. Bo-dock 3계층 모듈 아키텍처

Bo-dock은 보안성과 확장성을 모두 확보하기 위해 모듈을 **3개 레이어**로 엄격히 분리합니다.

| 계층 (`layer`) | 저장소 / 관리 주체 | 런타임 형태 | 배포 및 스토어 노출 |
| :--- | :--- | :--- | :--- |
| **`sysmod`** (시스템 모듈) | `Bodock-sysmod` (`@hiJiwho`) | 네이티브 시스템 브리지 (`second-layer` 웹뷰 호스트, 인증, RTDB, NEIS, 파일 시스템 등) | 모든 Bo-dock 설치 시 자동 탑재 · 공개 스토어 비노출 |
| **`firstmod`** (퍼스트파티 모듈) | `Bodock-firstmod` (`@hiJiwho`) | RFW + JS 번들 (`.bodock`) — 시계, 시간표, 급식, 평가, 클라우드 등 | Bo-dock 프리셋(`class`/`teacher`/`student`)에 따라 필수(강제) 설치 |
| **`secondmod`** (서드파티 모듈) | **`Bodock-store` (커뮤니티 오픈 PR)** | **HTML5 웹 앱** (`index.html` + `BodockSDK`) 또는 **URL 웹 앱** (`https://...`) | **누구나 GitHub PR로 제출 가능** · 스토어에서 자유롭게 설치/제거 |

외부 개발자가 제작·배포하는 모든 모듈은 **`"layer": "secondmod"`**로 실행되며, Bo-dock의 `second-layer` 샌드박스 웹뷰 위에서 `BodockSDK`를 통해 안전하게 학급 정보·저장소·알림 등의 기능을 호출합니다.

---

## 2. Bo-dock SDK v1.0.0 다운로드 및 CLI 사용법

### SDK 다운로드 및 설치
1. **[Bo-dock SDK v1.0.0 (bodock-sdk-v1.0.0.zip)](https://bodock.web.app/sdk/bodock-sdk-v1.0.0.zip)** 파일을 내려받아 압축을 풉니다.
2. Node.js 18 이상 환경에서 포함된 `bodock-cli.mjs`를 실행해 모듈을 생성·검증·패키징할 수 있습니다.

### CLI 주요 명령어 (`bodock-cli.mjs`)

```bash
# 1) 새 서드파티 모듈 프로젝트 스캐폴딩 생성
node bodock-cli.mjs init ext-my-module

# 2) manifest.json 스키마, 필수 필드, 권한 및 엔트리 파일 검증
node bodock-cli.mjs validate ./ext-my-module

# 3) 로컬 테스트(서드파티 설치) 및 배포용 패키지 번들링
node bodock-cli.mjs pack ./ext-my-module
```

### HTML5 모듈에서 `BodockSDK` 연동하기
HTML 파일의 `<head>`에 공식 SDK 스크립트(`https://bodock.web.app/sdk/bodock-sdk.js`)를 추가하면 전역 `window.BodockSDK` 객체를 사용할 수 있습니다. 오프라인이나 일반 브라우저 미리보기 환경을 위해 간단한 폴백(fallback)을 함께 작성하는 것을 권장합니다.

```html
<script src="https://bodock.web.app/sdk/bodock-sdk.js" defer></script>
<script>
  window.addEventListener('DOMContentLoaded', async () => {
    const sdk = window.BodockSDK;
    if (!sdk) return;

    // 1. 학교/학급 프로필 조회 (permissions: ["school"])
    const profile = await sdk.school.getProfile();
    console.log(profile.schoolName, profile.grade, profile.classNum);

    // 2. 모듈 전용 Key-Value 데이터 저장/조회 (permissions: ["kv"])
    await sdk.kv.set('last_topic', '체육 종목 투표');
    const saved = await sdk.kv.get('last_topic');

    // 3. Bo-dock 네이티브 토스트 알림 표시 (permissions: ["toast"])
    sdk.toast.show('학급 투표가 저장되었습니다.');
  });
</script>
```

> 실제 동작하는 전체 예시는 **[`examples/ext-classroom-poll/`](./examples/ext-classroom-poll/)** 에서 확인할 수 있습니다.

---

## 3. `manifest.json` 전체 명세

모든 서드파티 모듈 폴더의 최상위에는 `manifest.json` 파일이 있어야 합니다.

### 필수 및 주요 필드

| 필드 | 타입 | 필수 여부 | 설명 |
| :--- | :--- | :---: | :--- |
| `id` | `string` | **필수** | 모듈 고유 ID (영문 소문자·숫자·하이픈 권장). **`modules/<id>/` 폴더명과 정확히 일치해야 합니다.** |
| `name` | `string` | **필수** | 스토어 및 독(Dock)에 표시되는 모듈 이름 |
| `version` | `string` | **필수** | SemVer 형식 버전 (예: `"1.0.0"`) |
| `layer` | `string` | **필수** | 외부 PR은 반드시 **`"secondmod"`** |
| `roles` | `string[]` | **필수** | 대상 사용자 역할 배열. `"teacher"`, `"student"`, `"class"` 중 **최소 1개 이상 필수** (미지정 시 PR 자동 반려) |
| `entry` | `string` | 조건부 | HTML 앱 방식일 때 진입점 파일 경로 (기본값: `"index.html"`). `url`과 둘 중 하나 필수 |
| `url` | `string` | 조건부 | URL(NW.js 스타일) 웹 앱 방식일 때 `https://` 주소. `entry`와 둘 중 하나 필수 |
| `presentation` | `string` | 권장 | 모듈 실행 창 형태: `"modal"`(팝업 모달), `"panel"`(사이드/플로팅 패널), `"fullscreen"`(전체 화면) 등 |
| `developer` | `string` | 권장 | 개발자 또는 팀 이름 (예: `"Bo-dock Community"`) |
| `category` | `string` | 권장 | 스토어 분류 (예: `"classroom"`, `"tools"`, `"web"`, `"productivity"`) |
| `description` | `string` | 권장 | 스토어 카드에 표시되는 한 줄 소개 |
| `permissions` | `string[]` | 권장 | 모듈이 요청하는 권한 목록 (아래 권한표 참고, 없으면 `[]`) |
| `icon` | `string` | 권장 | Material Symbols / Bo-dock 아이콘 키 (예: `"poll"`, `"schedule"`, `"extension"`) |
| `brandColor` | `string` | 권장 | 대표 브랜드 시작 색상 HEX (예: `"#06B6D4"`) |
| `brandColorEnd` | `string` | 권장 | 그라데이션 종료 색상 HEX (예: `"#3B82F6"`) |

### `permissions` 권한 목록 및 심사 구분

| 권한 | 기능 설명 | PR 심사 방식 |
| :--- | :--- | :--- |
| `storage` | 웹뷰 로컬 스토리지 저장 | **자동 통과 · 자동 머지** |
| `theme` | Bo-dock 테마(다크/라이트·포인트 색상) 조회 | **자동 통과 · 자동 머지** |
| `toast` | Bo-dock 네이티브 토스트 알림 표시 | **자동 통과 · 자동 머지** |
| `school` | 현재 학교·학년·반 프로필 조회 (`BodockSDK.school`) | `@hiJiwho` 수동 검수 (`needs-maintainer-review`) |
| `kv` | 학급/모듈 영속 Key-Value 저장소 (`BodockSDK.kv`) | `@hiJiwho` 수동 검수 (`needs-maintainer-review`) |
| `sys.auth`, `sys.rtdb`, `sys.drive`, `sys.os`, `sys.net` | 시스템 코어 API 접근 | `@hiJiwho` 수동 검수 (`needs-maintainer-review`) |

### `manifest.json` 예시 (`examples/ext-classroom-poll/manifest.json`)

```json
{
  "id": "ext-classroom-poll",
  "name": "실시간 학급 투표",
  "version": "1.0.0",
  "layer": "secondmod",
  "presentation": "modal",
  "developer": "Bo-dock Community",
  "roles": ["teacher", "class", "student"],
  "category": "classroom",
  "description": "교사와 학급이 2~4개의 선택지로 실시간 투표를 만들고, 화면 탭으로 즉시 득표를 집계·저장하는 Bo-dock SDK 서드파티 예시 모듈",
  "entry": "index.html",
  "permissions": ["school", "kv", "toast"],
  "icon": "poll",
  "brandColor": "#06B6D4",
  "brandColorEnd": "#3B82F6"
}
```

---

## 4. 로컬 테스트 방법 — Bo-dock Store "서드파티 설치"

PR을 올리기 전에 내 PC 또는 교실 Bo-dock 앱에서 직접 실행해 동작을 검증할 수 있습니다.

1. **사전 검증 및 패키징**
   ```bash
   python3 -m json.tool ./ext-my-module/manifest.json
   node bodock-cli.mjs validate ./ext-my-module
   node bodock-cli.mjs pack ./ext-my-module
   ```
2. **Bo-dock Store에서 로컬 설치**
   - Bo-dock 앱(또는 포털)에서 **Bo-dock Store**를 엽니다.
   - 상단(또는 설정 영역)의 **"서드파티 설치"** 버튼을 클릭합니다.
   - `bodock-cli.mjs pack`으로 생성된 번들 파일(또는 로컬 개발 폴더/URL)을 선택해 설치합니다.
3. **체크리스트 확인**
   - `presentation` 설정(`modal` 등)에 맞게 화면 레이아웃이 깨지지 않는지 확인합니다.
   - `BodockSDK.school.getProfile()`, `BodockSDK.kv.get/set()`, `BodockSDK.toast.show()` 등 요청한 권한 API가 정상 동작하는지 확인합니다.
   - `brandColor`, `brandColorEnd`, `icon`이 스토어 및 독(Dock)에 의도대로 표시되는지 확인합니다.

---

## 5. `hiJiwho/Bodock-store` PR 제출 및 자동 심사 안내

로컬 테스트가 끝나면 아래 순서대로 공식 스토어에 배포할 수 있습니다.

1. **[`hiJiwho/Bodock-store`](https://github.com/hiJiwho/Bodock-store)** 저장소를 **Fork** 합니다.
2. `modules/<내-모듈-id>/` 폴더를 만들고 파일을 추가합니다.
   - **HTML 앱 방식**: `manifest.json` + `index.html` (및 필요한 정적 에셋)
   - **URL 웹 앱 방식**: `"url": "https://..."`가 포함된 `manifest.json`
3. JSON 문법 및 SDK 검증을 실행합니다.
   ```bash
   python3 -m json.tool modules/<내-모듈-id>/manifest.json
   node bodock-cli.mjs validate modules/<내-모듈-id>
   ```
4. `hiJiwho/Bodock-store`의 **`main`** 브랜치로 **Pull Request**를 생성합니다.

### 자동 심사 봇 (`store-pr-bot`) 규칙
- 외부 PR은 **`modules/<모듈-id>/`** 경로의 파일만 수정할 수 있습니다.
- `manifest.json`의 `id`가 폴더명과 일치해야 하며, `name`, `version`, `layer: "secondmod"`, `roles`(1개 이상)가 반드시 포함되어야 합니다. (`required: true`는 설정 불가)
- **안전 권한(`storage`, `theme`, `toast`)만 사용하거나 권한이 없는 모듈**: 봇이 검증 통과 즉시 **자동 머지(Squash)** 하며, 몇 분 내 GitHub Pages 스토어와 `registry.json`에 자동 반영됩니다.
- **추가 권한(`school`, `kv`, `sys.*` 등)을 요청하는 모듈**: JSON 스키마 통과 후 `needs-maintainer-review` 라벨이 자동 부착되며, `@hiJiwho`의 보안 검수 후 머지됩니다.

---

## 6. 예시 모듈 (`examples/`)

| 폴더 | 설명 |
| :--- | :--- |
| [`examples/ext-classroom-poll/`](./examples/ext-classroom-poll/) | **실시간 학급 투표** — `BodockSDK` (`school`, `kv`, `toast`) 연동, Obsidian Carbon + Electric Cobalt/Cyan UI, 2~4지선다 생성 및 실시간 득표 애니메이션·영속 저장 |
| [`examples/sample-html-module/`](./examples/sample-html-module/) | 권한 없는 최소 구성 HTML5 모듈 (자동 머지 예시) |
| [`examples/sample-url-module/`](./examples/sample-url-module/) | `index.html` 없이 외부 `https://` 웹사이트를 앱으로 띄우는 URL 모듈 예시 |
