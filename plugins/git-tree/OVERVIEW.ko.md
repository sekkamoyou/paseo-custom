Git Tree는 Paseo 작업 공간을 위한 읽기 전용 Git 기록·브랜치 탐색기입니다. 커밋 그래프를 매끄러운 SVG 레인 레이아웃으로 표시하고, 로컬·원격 브랜치, 워크트리, 태그, 스태시를 둘러볼 수 있으며, 작업 공간 패널이나 탐색기에서 커밋 상세와 인라인 파일 diff를 열 수 있습니다.

## 작업 공간 패널

**Git Tree**를 등록하면 `id: "git-tree"`인 작업 공간 패널이 추가되며 메인 작업 공간에 둘 수 있습니다 (`locations: ["explorer", "workspace"]`, `minWidth: 320`). Command Center의 작업 공간 동작에서 **Open Git Tree**(`open-git-tree`)로 열 수 있고, **Settings → Plugins → Git Tree**에서 설정 화면이 열립니다.

패널 헤더에는 저장소 이름, 현재 브랜치(분리된 경우 `HEAD` 배지), 작업 트리 요약(`+스테이징 ~언스테이징 ?추적 안 함`, 충돌 시 `!충돌` 추가, 깨끗하면 초록 점)이 표시됩니다. 헤더 버튼으로 ref·워크트리 서랍, 검색, 새로고침, 설정을 열고 닫습니다.

헤더 아래:

- **빠른 필터**로 **All** ref와 **HEAD** 사이를 전환하고, 선택한 브랜치·태그·워크트리의 지울 수 있는 칩을 표시합니다.
- **검색**은 비제어 입력(Android 한글 IME 안전)이며 호스트에서 커밋 해시 접두사, 작성자 이름·이메일, 제목, ref 장식을 검색합니다.
- **커밋 그래프**는 커밋마다 고정 높이 행 하나를 표시합니다. 왼쪽에는 레인 너비와 행 높이에 맞게 잘린 정사각형 SVG 그래프 셀이 있고, 첫 줄에는 ref 배지와 제목, 둘째 줄에는 짧은 해시·작성자·상대 시간이 표시됩니다. 커밋을 누르면 인스펙터가 열립니다. 기록이 더 있으면 **더 불러오기**로 추가 페이지를 가져옵니다.

작업 공간 폴더 자체가 Git 저장소가 아니면 호스트가 하위 디렉터리를 최대 2단계까지 스캔해(`node_modules`, 빌드 출력, 숨김 폴더 제외) `subapp/.git`이나 여러 저장소가 들어 있는 폴더 같은 중첩 저장소를 찾습니다. 하나면 자동으로 열고, 여러 개면 헤더 아래 가로 스위처 칩 바로 전환할 수 있으며 활성 저장소의 상대 경로가 헤더 배지로 표시됩니다. 커밋 상세와 파일 diff는 활성 저장소 루트에서 불러옵니다.

## Ref·워크트리 서랍

접을 수 있는 서랍에는 **로컬** 브랜치, **원격** 브랜치, **워크트리**, **태그**, **스태시** 탭이 있습니다.

- 로컬·원격 브랜치는 `/` 기준으로 접을 수 있는 폴더 트리로 묶이며(예: `feat/alpha`, `feat/beta`는 `feat` 아래), 현재 브랜치 표시와 업스트림 추적 `↑앞섬 ↓뒤짐` 배지가 함께 표시됩니다.
- 워크트리는 경로와 체크아웃된 브랜치, 현재 워크트리 표시를 보여주며, 선택하면 패널의 대상이 해당 체크아웃으로 바뀝니다.
- 태그와 스태시는 한 번에 필터로 선택할 수 있고, 스태시를 선택하면 커밋 상세와 파일 diff가 바로 열립니다.
- 브랜치나 태그를 선택하면 해당 ref로 기록 범위가 좁혀지고 활성 필터 칩이 표시됩니다.

## 커밋 상세·diff 인스펙터

인스펙터는 `onLayout`으로 패널 너비에 맞춰 배치됩니다. 680px보다 넓으면 오른쪽 분할 패널, 좁은 탐색기·모바일 레이아웃에서는 닫기 버튼이 있는 하단 절반 패널로 표시됩니다. 전체 제목과 본문, 모든 ref 배지, **해시 복사** 버튼이 있는 전체 해시, 누를 수 있는 부모 짧은 해시, 작성자·시각, 요약 통계(`N files · +A -D`)를 보여줍니다.

변경된 파일 행에는 상태 배지, 경로(이름 변경 시 `oldPath → path`), `+N -M` 또는 `Binary`가 표시됩니다. 파일을 누르면 인라인 통합 diff 뷰어가 열리고, `+`, `-`, `@@`, 헤더 줄이 색상으로 구분된 고정폭 텍스트로 가로 스크롤 영역에 표시됩니다. 바이너리 파일, 빈 diff, 잘린 출력 안내도 함께 보여줍니다.

## 읽기 전용 호스트 RPC

모든 Git 접근은 `server/git-service.ts`에서 `execFile("git", ["--no-pager", ...args], { cwd, maxBuffer, timeout })`로 실행되며 셸 보간을 사용하지 않습니다. 커밋 해시는 4–40자 hex 또는 `stash@{N}`만 허용하고, `-`로 시작하는 ref 필터는 거부하며, 파일 경로는 항상 `--` 뒤에 전달합니다. 명령은 `GIT_OPTIONAL_LOCKS=0`으로 실행되어 저장소에 쓰지 않습니다.

- **`git.tree.overview`** — 입력 `{ workspaceId?, directory?, refFilter?, scope?, search?, limit?, skip?, includeRemotes?, includeStashes? }`. `directory` 또는 작업 공간에서 대상을 찾은 뒤 `rev-parse --show-toplevel`, `rev-parse --abbrev-ref HEAD`, `rev-parse HEAD`, `status --porcelain=v1`, 업스트림 ahead/behind가 포함된 로컬·원격·태그 ref용 `for-each-ref`, `worktree list --porcelain`, `stash list`, NUL 구분 기록을 쓰는 `git log --topo-order`를 실행해 특수문자가 있는 제목·작성자도 깨지지 않게 파싱합니다. 비 Git 폴더, 커밋 없는 저장소, 분리된 HEAD, 연결된 워크트리를 처리합니다. `isGitRepo`, `repoRoot`, `repoName`, `currentBranch`, `headHash`, `isDetachedHead`, `workingTree`, `branches: { local, remote }`, `worktrees`, `tags`, `stashes`, `commits`, `hasMore`, `error`를 반환합니다.
- **`git.tree.commit_detail`** — 입력 `{ workspaceId?, directory?, hash }`. 메타데이터(`hash`, `shortHash`, `parents`, 작성자·커미터, 날짜, `subject`, `body`, `refs`), 집계 `stats`, 파일 목록(`path`, 선택적 `oldPath`, `status`(`A`/`M`/`D`/`R`/`C`/`T`/`U`), `additions`, `deletions`, `binary`)을 반환합니다. `--root`와 첫 부모 기준 diff를 쓴 `git show --numstat` + `git show --name-status -M`으로 루트 커밋과 병합의 변경도 표시합니다.
- **`git.tree.commit_file_diff`** — 입력 `{ workspaceId?, directory?, hash, path, oldPath? }`. `{ path, binary, truncated, diff }`를 반환하며 `git show --format= --patch --root` 출력을 1,200줄 / 200 KB로 제한해 큰 diff도 모바일에서 빠르게 유지합니다.

## 그래프 엔진과 파서

`shared/git-graph.ts`는 호스트와 클라이언트가 공유하는 순수 모듈입니다.

- `computeCommitGraphLayout(commits, headHash)`는 8색 팔레트에서 안정적인 색을 배정한 결정적 레인을 만들고, 직선 레일, 브랜치 분기·병합 곡선, 중복 레인 합류, 루트, 옥토퍼스 병합, 병합 이중 노드, HEAD 강조 링을 처리합니다.
- `renderGraphRowSvg(rowLayout, options)`는 정사각형 SVG(`squareSize = max(graphWidth, rowHeight)`)를 만들며 내용은 `[0..graphWidth, 0..rowHeight]` 안에만 그립니다. 전체 높이 레일은 `stroke-linecap="butt"`를 사용해 인접 행이 틈 없이 이어지고, 클라이언트는 정사각형 아이콘을 레인 셀에 맞게 잘라 데스크톱·Android·iOS에서 동일하게 렌더링합니다.
- `buildBranchHierarchyTree(branches)`는 `/`로 구분된 브랜치 이름을 정렬된 접이식 폴더·리프 노드로 묶습니다.
- 파서: `parseGitLogRecords`, `parseGitRefsOutput`, `parseWorktreePorcelain`, `parseGitStatusPorcelain`, `parseCommitFilesOutput`, `parseUnifiedDiffLines`, `parseStashList`.

## 설정

**Settings → Plugins → Git Tree**에서 (호스트 범위, 버전 1):

- **기본 커밋 제한** — 처음 불러올 커밋 수 25–500 (기본 100).
- **원격 브랜치 표시** — ref 트리와 전체 ref 범위에 원격 추적 브랜치 포함 (기본 켜짐).
- **태그 표시** — ref 트리와 커밋 배지에 태그 표시 (기본 켜짐).
- **스태시 표시** — 스태시를 나열해 커밋 상세를 열 수 있게 함 (기본 켜짐).
- **탐색기 사이드 패널에 자동 열기** — 기본 꺼짐(선택): 탐색기 사이드 패널을 열 때 Git 저장소(중첩 저장소 포함)가 있는 작업 공간에서만 Git Tree 탭을 백그라운드로 자동 추가합니다. 직접 닫은 탭은 기기별로 기억하며 이 화면에서 초기화할 수 있습니다.

모든 UI 문자열은 영어, 한국어, 일본어로 현지화되어 있습니다.

Paseo 0.21.3 이상이 필요합니다.
