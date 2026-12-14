# paseo-custom

[English](./README.md) | **한국어** | [日本語](./README.ja.md)

[Paseo](https://paseo.sh)용 커스텀 플러그인 모노레포입니다. `plugins/` 아래의 각 폴더는 독립된 Paseo 플러그인으로, 필요한 플러그인만 골라 설치할 수 있습니다.

## 플러그인 목록

| 플러그인 | 경로 | 설명 |
| --- | --- | --- |
| `section-sidebar` | [`plugins/section-sidebar`](./plugins/section-sidebar) | 프로젝트와 워크스페이스를 커스텀 접이식 섹션(회사/개인 등)으로 분류하고, 드래그 앤 드롭 순서 변경·섹션 이동, 우클릭 편집, 멀티 호스트 필터링, 프로젝트 아이콘 자동 탐색, 경로 기반 자동 분류(기본 비활성화), 영/한/일 다국어를 지원합니다. |
| `split-view` | [`plugins/split-view`](./plugins/split-view) | 명령 센터나 기본 사이드바에서 다른 세션을 Paseo 기본 워크스페이스 패인에 나란히 엽니다. |

두 플러그인을 모두 활성화하면 섹션 사이드바의 워크스페이스와 독립 세션에 **스플릿으로 열기**가 추가됩니다. 각 플러그인은 독립적으로 설치해 사용할 수 있습니다.

## 설치 방법

먼저 Paseo 데몬에서 플러그인 기능을 활성화합니다 (최초 1회):

```bash
paseo daemon config set pluginsEnabled true
```

### Paseo 앱에서 설치 (Settings → Plugins → 소스에서 설치)

원하는 플러그인의 소스 문자열을 그대로 붙여넣으세요:

- `git:sekkamoyou/paseo-custom:plugins/section-sidebar`
- `git:sekkamoyou/paseo-custom:plugins/split-view`

### CLI로 GitHub에서 설치

```bash
paseo plugin add git:sekkamoyou/paseo-custom:plugins/section-sidebar
paseo plugin enable section-sidebar

paseo plugin add git:sekkamoyou/paseo-custom:plugins/split-view
paseo plugin enable split-view
```

### 로컬 클론 폴더에서 설치

```bash
paseo plugin add /경로/paseo-custom/plugins/section-sidebar
paseo plugin enable section-sidebar

paseo plugin add /경로/paseo-custom/plugins/split-view
paseo plugin enable split-view
```

`section-sidebar`를 활성화한 뒤 **Settings → Sidebar → Sidebar view**에서 **섹션 사이드바**를 선택하면 바로 적용됩니다.

## 업데이트

GitHub 소스(`git:sekkamoyou/paseo-custom:...`)로 설치한 플러그인은 새 커밋이나 릴리스 태그(`<plugin-id>-vX.Y.Z`)가 푸시되면 **Settings → Plugins** 또는 CLI에서 자동으로 업데이트를 감지합니다:

```bash
paseo plugin update --check --all
paseo plugin update section-sidebar
paseo plugin update split-view
```

로컬 디렉터리에서 설치한 경우에는 `paseo plugin reload <plugin-id>`로 즉시 반영합니다. 변경 이력은 [CHANGELOG.md](./CHANGELOG.md)에서 확인할 수 있습니다.

## 개발 방법

각 플러그인은 `plugins/<plugin-id>/` 안에 완전히 독립되어 있습니다:

```bash
cd plugins/section-sidebar
bun install
bun test
bun run typecheck
paseo plugin reload section-sidebar
```

## 라이선스

[MIT](./LICENSE)
