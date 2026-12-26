Remote Preview는 Paseo Relay를 통해 원격 기기(휴대폰, 태블릿, 다른 노트북)에서도 호스트의 웹 콘텐츠를 그대로 볼 수 있게 하는 플러그인입니다. 로컬 HTML 파일의 에셋을 하나의 자체 포함 문서로 묶어 원격 기기에서 이미지가 깨지지 않게 하고, 로컬 포트나 정적 폴더를 비공개 Tailscale Serve 또는 공개 Cloudflare Quick Tunnel HTTPS URL로 노출할 수 있습니다.

## 묶인 HTML 미리보기

탐색기에서 `.html` 또는 `.htm` 파일을 열면 전용 **HTML 미리보기** 파일 패널이 표시됩니다. 플러그인은 호스트에서 HTML을 읽고 해석 가능한 모든 로컬 참조를 인라인 데이터로 바꿉니다.

- `<img>`, `<source>`, `<video>` 포스터, `<audio>`, `<svg><image>`(`href`, `xlink:href`), 파비콘, `<link rel="stylesheet">` CSS.
- `srcset` 후보는 너비·밀도 설명자를 그대로 유지합니다.
- 연결된 CSS와 인라인 CSS는 최대 3단계까지 순환을 막으며 `@import`를 재귀 해석하고, 각 스타일시트 폴더 기준으로 `url(...)`을 다시 작성합니다.
- 로컬 `<script src>`는 `type="module"` 같은 속성을 유지한 채 본문을 인라인하며 `</script`는 `<\/script`로 이스케이프합니다.
- `<base href>`는 상대 경로 해석에 반영한 뒤 제거합니다. 샌드박스 프레임에서는 base URL을 쓸 수 없기 때문입니다.

결과물은 패널을 가득 채우는 Paseo의 샌드박스 `HtmlFrame`에 표시됩니다. 주입된 브리지 스크립트가 페이지 안의 상대 링크 클릭을 가로채므로 `.html` 이동과 뒤로/앞으로 버튼이 동작합니다. 파일 패널은 `file.watch()`로 디스크 변경을 감지해 자동으로 다시 불러옵니다. 단일 에셋·전체 번들 크기 제한을 넘거나, 없거나, `@import` 깊이를 넘은 에셋은 원래 참조를 남긴 채 건너뛰고 접을 수 있는 건너뛴 에셋 목록에 보고됩니다.

외부 HTTPS 스타일시트·스크립트·이미지·폰트는 링크를 유지하며, **외부 HTTPS 리소스 허용**이 켜져 있을 때만 프레임 CSP를 통해 허용됩니다. 번들 과정에서 외부 출처를 수집합니다. 작업 공간 패널도 같은 미리보기 컴포넌트를 사용합니다.

## Remote Preview 패널

**Remote Preview** 작업 공간 패널은 작업 공간 창이나 탐색기에 둘 수 있고 두 개의 탭이 있습니다.

- **HTML 미리보기** — `file:///…` URL, `~/…` 경로, 절대 경로, 작업 공간 상대 경로를 입력해 호스트의 아무 `.html` 파일이나 엽니다. 최근 작업 공간 에이전트 채팅과 얕은 작업 공간 폴더(`dist`, `build`, `public`, `docs`, `out`, 최대 2단계)에서 자동 감지한 `.html` / `.htm` 칩도 보여줍니다.
- **로컬호스트 및 터널** — 최근 작업 공간 채팅에서 감지한 `http://localhost:<포트>` / `http://127.0.0.1:<포트>` 링크를 한 번의 탭으로 노출하고, 로컬 포트·URL 또는 정적 폴더 경로를 직접 입력할 수 있습니다. 활성 터널에는 비공개/공개 배지, 시스템 브라우저로 여는 클릭 가능한 HTTPS URL, URL 복사, 중지 버튼이 표시됩니다.

Command Center의 작업 공간 동작에서도 패널을 열 수 있습니다.

데스크톱에서는 이 기기에 로컬인 호스트에 대해 입력창의 원탭 미리보기 pill을 숨길 수 있습니다. pill의 `EyeOff` 버튼이나 **Settings → Plugins → Remote Preview → This Device**에서 호스트를 로컬로 표시하세요. 이 설정은 해당 기기에만 저장되고 거기서 다시 켤 수 있으며, 모바일 클라이언트에서는 항상 pill이 유지됩니다. 수동 패널과 탐색기 파일 패널은 계속 사용할 수 있습니다.

## 터널과 정리

- **Tailscale Serve**는 `tailscale serve --https=<포트> http://<호스트>:<로컬포트>`를 포그라운드로 실행합니다. Tailscale이 실행 중이고 MagicDNS 이름이 있는지 확인한 뒤 `tailscale serve status --json`을 읽어 사용 중인 포트를 피하고 `8443–8450`, `10000`, `10001`에서 빈 HTTPS 포트를 고릅니다. 노출 범위는 내 테일넷뿐입니다. 중지 시 serve 설정을 해제합니다.
- **Cloudflare Quick Tunnel**은 `cloudflared tunnel --url http://<호스트>:<로컬포트> --no-autoupdate`를 실행하고 출력에서 임시 `https://<슬러그>.trycloudflare.com` URL을 추출합니다.
- **정적 폴더**는 경로 이탈을 엄격히 막는 내장 임시 `127.0.0.1:0` HTTP 서버로 제공한 뒤 같은 방식으로 터널링합니다.
- **자동**은 Tailscale Serve를 먼저 시도하고 실패하면 Cloudflare Quick Tunnel로 넘어갑니다. 선호 제공자도 먼저 시도한 뒤 대체합니다. 터널을 중지하거나 플러그인이 종료되면 실행한 터널 프로세스와 정적 HTTP 서버를 모두 종료·정리합니다.

## 설정

**Settings → Plugins → Remote Preview**에서:

- **외부 HTTPS 리소스 허용** — 미리보기 안에서 외부 HTTPS 스타일시트·스크립트·이미지·폰트를 허용합니다(기본 켜짐).
- **단일 에셋 최대 크기** — 1–25 MB(기본 5 MB), 더 큰 로컬 파일은 건너뜁니다.
- **전체 번들 최대 크기** — 2–50 MB(기본 15 MB).
- **선호 터널 제공자** — 자동, Tailscale Serve(비공개), Cloudflare Quick Tunnel(공개).
- **Tailscale 바이너리 경로** / **cloudflared 바이너리 경로** — 선택 사항이며, 비워 두면 `PATH`의 `tailscale` / `cloudflared`를 사용합니다.

Paseo 0.21.3 이상이 필요합니다.
