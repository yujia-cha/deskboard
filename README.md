# deskboard

Windows 바탕화면 위젯 대시보드. 위젯 11종.

시계(스타일 8종) · 캘린더 · 날씨 · 할 일 · 바로가기 폴더 ·
Claude Code 사용량 · CPU/GPU/RAM/네트워크/프로세스 · Spotify ·
플레이타임(게임 + 등록한 프로그램) · GitHub.

시계는 8가지 — 사각 블록 · 네온 · LED 도트매트릭스 · 문자 도트 · 시스템 폰트 ·
워드 클락(영어/한국어) · 바이너리 · 피보나치.

- 완전 투명한 창이 모니터 작업영역 전체를 덮고 항상 바탕화면 바로 위(다른 창 뒤)에 머문다. 설정에서 모니터 선택.
- 카드 불투명도·모서리 반경을 설정에서 조절.
- 카드는 반투명 표면이라 뒤의 바탕화면(라이브 배경화면 포함)이 그대로 비친다. 화면을 캡처하지 않는다.
- **카드 테두리의 진하기와 두께**를 설정에서 따로 조절한다. 복잡한 배경화면 위에서도 카드 경계가 묻히지 않는다.
- 반투명 ↔ 단색 전환, 다크/라이트 팔레트(시스템 테마 추종 가능), 카드 스타일 4종, 강조색 변경.
- Win+D(바탕화면 보기)를 눌러도 대시보드는 숨지 않는다.
- 위젯을 자유롭게 배치/크기 조절 (트레이 메뉴 → 편집 잠금/해제, `Esc` 로 잠금). 편집 모드에서 **네 변·네 모서리 어디를 끌어도** 크기가 바뀐다 (왼쪽·위를 끌면 반대편이 고정된다). 위젯 설정에서 크기 프리셋/px 지정, 내용은 크기에 맞춰 자동 확대·축소.
- 편집 모드에서 **빈 곳을 드래그하면 여러 위젯이 한 번에 선택**되고(`Ctrl`/`Shift` 클릭으로 하나씩 더하거나 뺀다), 그중 하나를 끌면 간격을 유지한 채 함께 움직인다. `Esc` 는 선택 해제 → 잠금 순서로 한 단계씩 되돌린다.
- 위젯이 없는 빈 영역은 클릭이 바탕화면으로 통과한다 (아이콘 클릭 가능).
- 새 위젯은 폴더 하나로 추가: [docs/ADDING_A_WIDGET.md](docs/ADDING_A_WIDGET.md)

## 실행

```powershell
npm install
npm run tauri dev
```

설치 파일 만들기: `npm run tauri build` → `src-tauri/target/release/bundle/nsis/*.exe`

**배포는 GitHub 릴리스로 한다.** 저장소에는 소스만 올리고, `v*` 태그를 밀면 GitHub Actions 가
Windows 러너에서 설치본을 빌드·서명해 릴리스에 붙인다. 설치된 앱은 그 릴리스를 보고 스스로
업데이트한다 (설정 → 업데이트). 절차와 시크릿 설정은 [docs/RELEASE.md](docs/RELEASE.md).

## 위젯별 준비물

| 위젯 | 필요한 것 |
|---|---|
| 시계 · 캘린더 | 없음 |
| 시스템 | GPU: `nvidia-smi`(NVIDIA 드라이버). CPU 온도: [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) 실행 + Options → Remote Web Server 켜기 (포트 8085) |
| Claude 한도 | 위젯의 [브라우저로 로그인] → claude.ai 승인 → 표시된 코드를 붙여넣기. 5시간 / 주간 한도 % 를 2분마다, 그리고 Claude Code 사용 직후 즉시 동기화. (Claude Code 와 같은 OAuth 클라이언트를 쓰는 비공식 방식, 토큰은 Windows DPAPI 로 암호화해 `%APPDATA%\com.user.deskboard\claude.dat` 에. 0.4.x 의 평문 `claude.json` 은 처음 실행 때 옮기고 지웁니다) |
| 날씨 | 없음 — [Open-Meteo](https://open-meteo.com) 는 가입도 API 키도 필요 없습니다. 위젯에서 도시를 검색하거나 위도·경도를 직접 넣으세요 |
| 할 일 | 없음 |
| 플레이타임 | 없음. 앞에 떠 있는 창의 **실행 파일 이름만** 기록합니다 — 창 제목은 저장하지 않습니다. 3분 이상 입력이 없으면 세지 않습니다. 기록은 `%APPDATA%\com.user.deskboard\activity.sqlite`, 120일 뒤 자동 삭제 |
| GitHub | **classic** Personal Access Token — 위젯의 [토큰 만들기] 를 누르면 필요한 스코프(`repo`, `notifications`, `read:user`)가 선택된 채로 열립니다. `read:user` 가 없으면 기여도 잔디만 비어 보입니다. fine-grained 토큰은 리뷰 요청 PR 검색에서 403 이 납니다. 토큰은 Windows DPAPI 로 암호화해 저장하며 이 PC 의 이 계정에서만 풀립니다. 보여주는 것: 최근 1년 기여도 잔디, 리뷰 요청·담당 이슈·미확인 알림 수, 그리고 등록한 저장소(8개까지)마다 열린 PR/이슈·내 차례인 것·그 저장소의 알림·기본 브랜치 CI |
| YouTube Music (지금 재생 중) | 없음 — 브라우저나 앱에서 재생 중인 곡을 Windows 미디어 세션에서 읽습니다. 시간 바를 눌러 이동할 수 있습니다. 브라우저 탭은 사이트를 알려 주지 않아 브라우저에서 재생 중인 다른 영상도 함께 보일 수 있습니다 |
| YouTube 플레이어 | 없음 — 위젯 안의 작은 브라우저로 youtube.com 을 그대로 씁니다(검색·추천·재생목록). 로그인은 선택이며, 앱 안 브라우저라 구글이 로그인을 막을 수 있습니다. 유튜브·구글 주소만 열고 다른 링크는 기본 브라우저로 엽니다 |
| Spotify | [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) 에서 앱 생성 → Redirect URI `http://127.0.0.1:8888/callback` 추가 → Client ID 를 위젯에 입력. 재생 제어는 Premium 계정만 |

## 다른 PC 에 설치할 때
- 설치 파일은 **현재 사용자 계정에만** 설치합니다(관리자 권한 불필요). 자동 시작이 `HKCU\...\Run` 을 쓰기 때문입니다.
- 서명하지 않은 설치 파일이라 처음 실행하면 SmartScreen 이 "Windows의 PC 보호"를 띄웁니다 — [추가 정보] → [실행].
- 설정·토큰·기록은 모두 `%APPDATA%\com.user.deskboard\` 안에 있습니다. 이 폴더를 복사하면 배치가 그대로 따라오지만, DPAPI 로 암호화한 토큰(`github.dat`·`spotify.dat`·`claude.dat`)은 **그 PC 의 그 계정에서만** 풀리므로 새 PC 에서는 다시 입력해야 합니다.
- 위젯 좌표는 선택한 모니터의 **작업영역 픽셀**입니다. 해상도가 작은 PC 로 설정을 옮기면 화면 밖으로 나간 위젯이 생길 수 있는데, 설정 → 레이아웃 초기화로 되돌립니다.

## 자동 시작
설치본은 Windows 로그인 시 자동으로 실행됩니다(기본 켜짐). 설정 → "Windows 시작 시 실행" 에서 끌 수 있고, 그 아래에 실제 등록 경로가 표시됩니다.
작업 관리자 → 시작 앱에서 deskboard 가 "사용 안 함" 이면 Windows 가 실행을 막으므로 거기서도 켜져 있어야 합니다.
이미 실행 중일 때 다시 실행하면 새 창을 만들지 않고 기존 대시보드를 보여줍니다.

## 트레이 메뉴
편집 잠금/해제 · 반투명/단색 전환 · 설정 · 표시/숨기기 · 종료
