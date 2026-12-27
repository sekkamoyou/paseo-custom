# paseo-custom

[English](./README.md) | **한국어** | [日本語](./README.ja.md)

[Paseo](https://paseo.sh)용 커스텀 플러그인 모노레포입니다. `plugins/` 아래의 각 폴더는 독립된 Paseo 플러그인으로, 필요한 플러그인만 골라 설치할 수 있습니다.

## 플러그인 목록

| 플러그인 | 경로 | 설명 |
| --- | --- | --- |
| `section-sidebar` | [`plugins/section-sidebar`](./plugins/section-sidebar) | 프로젝트와 워크스페이스를 커스텀 접이식 섹션(회사/개인 등)으로 분류하고, 드래그 앤 드롭 순서 변경·섹션 이동, 우클릭 편집, 멀티 호스트 필터링, 프로젝트 아이콘 자동 탐색, 프로젝트별 사용자 아이콘(색상이 있는 기본 아이콘, 이모지, 자동으로 64px로 조정되는 이미지), 경로 기반 자동 분류(기본 비활성화), 섹션을 고른 직접 프로젝트 추가 및 폴더 탐색(데스크톱 네이티브 OS 폴더 선택기와 인라인 폴더 탐색기 대체), Paseo 기본 UI로 추가한 프로젝트용 하단 빠른 지정 토스트, 상단 고정 접이식 활성 세션 개요, 저장된 사용자 지정 순서를 보존하는 사이드바 정렬 모드(기본, 응답 요청, 최신순, 오래된순, 이름 오름차순/내림차순), 영/한/일 다국어를 지원합니다. |
| `split-view` | [`plugins/split-view`](./plugins/split-view) | 명령 센터나 기본 사이드바에서 다른 세션을 Paseo 기본 워크스페이스 패인에 나란히 엽니다. |
| `generative-ui` | [`plugins/generative-ui`](./plugins/generative-ui) | 어떤 LLM 제공업체든 `generative-ui` 코드 블록으로 SVG 다이어그램, 차트·게이지, 계산기·슬라이더, 시뮬레이터, 라이브 프리뷰 같은 시각적 위젯을 채팅 본문에 바로 렌더링합니다. 기본값은 꺼짐이며 꺼진 상태에서는 프롬프트나 도구를 전혀 주입하지 않습니다. 입력창 토글, 입력창 위 `Generative UI` 상태 필(켜짐 유채색 / 꺼짐 무채색 아이콘), 샌드박스 `HtmlFrame`, 채팅별 개별 설정을 지원합니다. |
| `usage-sidebar` | [`plugins/usage-sidebar`](./plugins/usage-sidebar) | 사이드바 하단에 여러 제공업체의 사용량 미니 미터를 상주 표시합니다. 제공업체 SVG 아이콘, 진행 막대, 선택적 페이스 마커, 항목 이름 옆 초기화 카운트다운, 사용자 지정 고정 항목 이름, 현지화된 기간 라벨(`5시간`, `주간`, `월간`, `롤링`)을 지원합니다. 헤더나 미터를 클릭하면 전체 화면 대시보드 확장과 Command Center 단축키를 지원하는 네이티브 모달 개요가 열리며, 사용률/잔여율 전환, 수동 새로고침, 고정·순서 변경, 고정 항목 이름 변경(Android 한글 IME 안전), 계정 숨기기/숨김 해제, 영/한/일 다국어를 제공합니다. |
| `prompt-suggestions` | [`plugins/prompt-suggestions`](./plugins/prompt-suggestions) | 대화형 에이전트가 턴을 마치면 다음에 입력할 가능성이 높은 후속 프롬프트를 예측해 입력창 위에 클릭 가능한 제안 필로 표시합니다. `Tab`을 누르거나 필을 클릭해 입력창에 채워 넣고 포커스할 수 있으며, 입력 중에는 자동으로 숨고 입력창을 비우면 다시 나타나며 단축키는 Settings → Shortcuts에서 변경할 수 있습니다. Paseo의 숨겨진 `background: true, autoArchive: true` 도우미 에이전트와 자동 최속 모델 선택 또는 사용자 지정 `provider/model`을 사용하고, 최신 사용자 턴에서 한국어/일본어/영어를 감지해 해당 언어로 자연스럽게 제안하며 영/한/일 다국어를 지원합니다. |
| `remote-preview` | [`plugins/remote-preview`](./plugins/remote-preview) | `.html`/`.htm` 파일을 이미지·CSS·폰트·로컬 JS를 인라인 처리하는 번들 HTML 파일 뷰어와 런타임 동적 에셋 브리지로 미리보기하고, 모든 호스트의 HTML 경로나 `localhost` 서버를 비공개 Tailscale Serve 또는 Cloudflare Quick Tunnel로 워크스페이스 패널에서 엽니다. 채팅에서 HTML 파일이나 로컬 서버를 참조하면 원탭 입력창 미리보기 필을 표시하며, 기기별 로컬 호스트 숨김과 영/한/일 다국어를 지원합니다. |
| `git-tree` | [`plugins/git-tree`](./plugins/git-tree) | 탐색기와 워크스페이스 탭에서 쓰는 읽기 전용 Git 기록 패널입니다. 매끄러운 SVG 커밋 그래프, 브랜치·워크트리·태그·스태시 서랍, 작업 트리 상태 요약, 해시·작성자·메시지 검색, 인라인 파일 diff가 포함된 커밋 상세, 중첩 저장소 자동 발견, 영/한/일 다국어를 지원합니다. |

섹션 사이드바와 스플릿 뷰를 함께 활성화하면 섹션 사이드바의 워크스페이스와 독립 세션에 **스플릿으로 열기**가 추가됩니다. 각 플러그인은 독립적으로 설치해 사용할 수 있습니다.

## 설치 방법

먼저 Paseo 데몬에서 플러그인 기능을 활성화합니다 (최초 1회):

```bash
paseo daemon config set pluginsEnabled true
```

### Paseo 앱에서 설치 (Settings → Plugins → 소스에서 설치)

원하는 플러그인의 소스 문자열을 그대로 붙여넣으세요:

- `git:sekkamoyou/paseo-custom:plugins/section-sidebar`
- `git:sekkamoyou/paseo-custom:plugins/split-view`
- `git:sekkamoyou/paseo-custom:plugins/generative-ui`
- `git:sekkamoyou/paseo-custom:plugins/usage-sidebar`
- `git:sekkamoyou/paseo-custom:plugins/prompt-suggestions`
- `git:sekkamoyou/paseo-custom:plugins/remote-preview`
- `git:sekkamoyou/paseo-custom:plugins/git-tree`

### CLI로 GitHub에서 설치

```bash
paseo plugin add git:sekkamoyou/paseo-custom:plugins/section-sidebar
paseo plugin enable section-sidebar

paseo plugin add git:sekkamoyou/paseo-custom:plugins/split-view
paseo plugin enable split-view

paseo plugin add git:sekkamoyou/paseo-custom:plugins/generative-ui
paseo plugin enable generative-ui

paseo plugin add git:sekkamoyou/paseo-custom:plugins/usage-sidebar
paseo plugin enable usage-sidebar

paseo plugin add git:sekkamoyou/paseo-custom:plugins/prompt-suggestions
paseo plugin enable prompt-suggestions

paseo plugin add git:sekkamoyou/paseo-custom:plugins/remote-preview
paseo plugin enable remote-preview

paseo plugin add git:sekkamoyou/paseo-custom:plugins/git-tree
paseo plugin enable git-tree
```

### 로컬 클론 폴더에서 설치

```bash
paseo plugin add /경로/paseo-custom/plugins/section-sidebar
paseo plugin enable section-sidebar

paseo plugin add /경로/paseo-custom/plugins/split-view
paseo plugin enable split-view

paseo plugin add /경로/paseo-custom/plugins/generative-ui
paseo plugin enable generative-ui

paseo plugin add /경로/paseo-custom/plugins/usage-sidebar
paseo plugin enable usage-sidebar

paseo plugin add /경로/paseo-custom/plugins/prompt-suggestions
paseo plugin enable prompt-suggestions

paseo plugin add /경로/paseo-custom/plugins/remote-preview
paseo plugin enable remote-preview

paseo plugin add /경로/paseo-custom/plugins/git-tree
paseo plugin enable git-tree
```

`section-sidebar`를 활성화한 뒤 **Settings → Sidebar → Sidebar view**에서 **섹션 사이드바**를 선택하면 바로 적용됩니다. `generative-ui`를 활성화하면 기본값은 **꺼짐**입니다. 입력창의 **Generative UI** 토글이나 입력창 위 **Generative UI** 필을 클릭해 채팅별로 켜거나, **Settings → Plugins → Generative UI**에서 **기본적으로 Generative UI 켜기**를 활성화할 수 있습니다.

## 업데이트

GitHub 소스(`git:sekkamoyou/paseo-custom:...`)로 설치한 플러그인은 새 커밋이나 릴리스 태그(`<plugin-id>-vX.Y.Z`)가 푸시되면 **Settings → Plugins** 또는 CLI에서 자동으로 업데이트를 감지합니다:

```bash
paseo plugin update --check --all
paseo plugin update section-sidebar
paseo plugin update split-view
paseo plugin update generative-ui
paseo plugin update usage-sidebar
paseo plugin update prompt-suggestions
paseo plugin update remote-preview
paseo plugin update git-tree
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
