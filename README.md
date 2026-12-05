# Bo-dock Store (공식 모듈 스토어 · GitHub Pages)

> 라이브 스토어: **[https://hijiwho.github.io/Bodock-store/](https://hijiwho.github.io/Bodock-store/)**  
> 레지스트리 JSON: **`https://hijiwho.github.io/Bodock-store/registry.json`**

이 저장소에는 **빌드된 Bo-dock 모듈**만 올라갑니다.
- **시스템 모듈 (`Bodock-sysmod`)**: `second-layer`(웹뷰 호스트) 포함, 모든 Bo-dock 설치 시 자동 탑재되므로 스토어에 노출되지 않습니다.
- **퍼스트파티 모듈 (`firstmod`, RFW+JS)**: `@hiJiwho` 전용 관리 · Bo-dock 설치 시 필수(강제) 설치됩니다.
- **세컨드파티 모듈 (`secondmod`, HTML / URL 웹 앱)**: **누구나 GitHub PR로 제출**할 수 있습니다!

## 세컨드파티 모듈 PR 제출 방법
1. 이 저장소를 Fork한 뒤 `modules/<내-모듈-id>/` 폴더를 만듭니다.
2. 아래 두 방식 중 하나를 선택해 파일을 넣습니다 (`examples/` 참고):
   - **HTML 앱 방식**: `manifest.json` + `index.html` (및 빌드된 JS/CSS)
   - **URL(NW.js 스타일) 웹사이트 방식**: `manifest.json` 하나만 올리고 `"url": "https://..."` 지정
3. `main` 브랜치로 Pull Request를 보냅니다.

### 자동 심사 봇 (`store-pr-bot`) 규칙
- `layer`가 `"secondmod"`이고 `manifest.json` 형식이 올바른지 자동 검사합니다.
- **시스템 API 권한(`permissions`)을 요청하지 않는 일반 앱**: 봇이 즉시 통과 후 **자동 머지** → 몇 분 내 스토어에 자동 반영됩니다.
- **시스템 API(`sys.auth`, `sys.rtdb`, `sys.drive`, `sys.os`, `sys.net` 등)를 요청하는 앱**: `needs-maintainer-review` 라벨이 붙으며 `@hiJiwho` 수동 검수 후 머지됩니다.
