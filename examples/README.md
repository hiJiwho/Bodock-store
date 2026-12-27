# 모듈 예시 (validator v4 스키마)

여기 있는 예시는 `scripts/validate_pr.mjs` **v4 스키마** 기준입니다.

| 예시 | 티어 | 형식 | 올리는 위치 |
| --- | --- | --- | --- |
| [`ext-classroom-poll/`](ext-classroom-poll/manifest.json) | `third` | `.web.BDM` (HTML + SDK) | `third/ext-classroom-poll/` |
| [`sample-html-module/`](sample-html-module/manifest.json) | `third` | `.web.BDM` (HTML) | `third/sample-html-module/` |
| [`sample-url-module/`](sample-url-module/manifest.json) | `third` | `.web.BDM` (URL) | `third/sample-url-module/` |

## 외부 기여자 제출 규칙 (요약)

- PR로 수정할 수 있는 경로는 **`third/<id>/`** 또는 **`second/<id>/`** 뿐입니다. (`<id>` = `manifest.id`, 소문자 kebab-case, `sys-`·`mod-` 접두사 금지)
- `manifest.json` 필수 필드: `id`, `name`, `version`(SemVer, 예: `1.0.0`), **`tier`**
  - 웹 모듈은 폴더 위치와 같은 **`"tier": "third"`** + `"format": "web.BDM"`.
  - 노출 모드가 필요하면 **`"modes": ["classroom" | "teacher" | "student"]`** 를 씁니다. (구 `layer`·`roles` 필드는 v4에서 쓰지 않습니다.)
- `third` 티어 + 안전 로컬 권한(`storage`, `theme`, `toast` 또는 `[]`)만 요청하면 자동 머지됩니다.
  - 공개 API(`school`, `neis`, `timetable`, `kv`)나 특권 권한(`auth`, `os.*`, `fs`, `net`, …)을 요청하면 `needs-review`(@hiJiwho 검수)로 넘어갑니다.
  - `second` 티어(`.flutter.BDM`)는 항상 `needs-review`입니다.
- 외부 PR은 `"required": true`를 설정할 수 없고, `system` 티어에는 위젯을 켤 수 없습니다.

## 로컬에서 미리 검증하기

```bash
# 예시: third/sample-html-module/manifest.json 으로 복사한 뒤
node scripts/validate_pr.mjs --files third/sample-html-module/manifest.json --author <당신의 GitHub 아이디>
```

전체 규칙과 개발자 가이드는 [스토어 카탈로그](https://store.bodock.753210.xyz/) · [README](../README.md)를 참고하세요.
