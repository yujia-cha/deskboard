# Project: deskboard

Windows 바탕화면에 상주하는 개인 위젯 대시보드 (Tauri 2 + React 19 + TypeScript + Rust).
프레임 없는 투명 창(always-on-bottom)에 둥근 카드 위젯을 자유 배치한다.

## 기본 위젯
| id | 백엔드 Provider | 데이터 |
|---|---|---|
| `clock` | 없음 | 순수 프론트. 스타일 8종 — 격자 숫자 4종(블록·네온·LED매트릭스·문자도트, `DotDigits` 공용) · 시스템 폰트 · 워드 클락(`words.ts`, en/ko) · 바이너리 · 피보나치(`oddtime.ts`) |
| `sysmon` | `providers/sysmon` | **위젯이 떠 있을 때만 잰다**(`sysmon_set_active`, 위젯 수는 `sysmon/active.ts` 가 센다). sysinfo(CPU/RAM/네트워크) + nvidia-smi(GPU) + LibreHardwareMonitor(CPU 온도, 선택). CPU 상위 프로세스는 위젯이 켤 때만 수집(`sysmon_set_detail`) — 목록 갱신이 비싸다 |
| `claude-usage` | `providers/claude_usage` | **구독 한도 %** (5시간 / 주간 전체모델): 위젯 내 OAuth 로그인(`auth.rs`, Claude Code 와 같은 PKCE 흐름·클라이언트 id, 코드 붙여넣기) → 토큰은 `%APPDATA%/com.user.deskboard/claude.dat`(DPAPI) → `api.anthropic.com/api/oauth/usage` 120초 폴링(429 시 5분 백오프) + 트랜스크립트 변경 시 즉시. Claude Code 의 credentials 파일은 건드리지 않음. 로컬 비용 추정(`*.jsonl` 파싱, `resources/pricing.json`)은 옵션 |
| `calendar` | `providers/calendar` | SQLite (`%APPDATA%/com.user.deskboard/calendar.sqlite`). 조회는 화면 범위와 **겹치는** 일정(`starts_at < to AND ends_at >= from`). 종일 일정의 종료일은 **그날 포함**. 여러 날 일정은 주 단위로 잘린 가로 막대(◂ ▸, 넘치면 +N) — 날짜 계산·줄 배치는 순수 함수 `calendar/span.ts`. 날짜를 끌면 그 기간으로 편집기가 열린다. 저장 시 종료<시작·형식 오류는 백엔드에서도 거부. 삭제는 묻지 않고 되돌리기 토스트. **반복**(매일/매주/매월/매년 + 끝나는 날)은 원본 한 줄만 저장하고 `calendar_list` 가 범위 안 회차로 펼친다(`calendar/recur.rs` — 그 달에 없는 날은 건너뜀). 회차에는 `series_starts_at/ends_at`(원본)이 실려 오고, 회차를 고치거나·끌거나·지우면 **"이 일정만 / 모든 반복"** 을 묻는다 — 이 일정만은 원본의 `repeat_except`(빠진 회차 날짜 목록)에 그날을 더하고 고친 값은 반복 없는 일정으로 떼어 낸다(`calendar_detach`, 한 트랜잭션). 모든 반복은 회차가 원본에서 떨어진 날 수만큼 되돌려 원본을 고친다(`span.ts::toSeries`) — 원본 날짜가 바뀌면 **빠진 회차·끝나는 날도 같은 날 수만큼** 옮긴다(`carrySeriesDates`, 안 그러면 떼어 낸 회차가 되살아나 겹친다). 떼어 낸 회차는 `detached_from` 으로 원본을 가리켜 **원본을 지우면 함께 지워지고**, `calendar_delete` 가 지운 것들을 돌려줘 되돌리기가 그대로 다시 넣는다. 반복 규칙 자체를 바꾸면 묻지 않고 전체에 적용. **알림**은 백엔드 루프(30초, `remind.rs`)가 Windows 토스트로 띄운다 — 종일은 그날 오전 9시 기준, 앱이 꺼져 있던 동안 지난 알림은 울리지 않는다. 막대 몸통을 끌면 이동, 양 끝을 끌면 기간 조절(놓을 때 저장 + 되돌리기). 작게 줄이면(보기: 자동) '다가오는 일정' 목록. 반복·알림 열은 **더하기만** 해서 옛 버전도 그대로 연다 **구글 캘린더(읽기 전용)**는 `providers/gcal` — 사용자가 만든 데스크톱 OAuth 클라이언트 + PKCE(루프백 빈 포트, 콜백 대기는 `oauth.rs::wait_for_code` 공용), 토큰 `google.dat`(DPAPI), `gcal_list(from,to)` 범위별 5분 캐시·실패 시 지난 결과를 `stale` 로. 프론트는 `calendar/google.ts`(순수)·`GoogleDialogs.tsx`, 구글 일정(`source: "google"`)은 끌기·편집·삭제 대신 읽기 전용 보기. 절차는 [docs/GOOGLE_CALENDAR.md](docs/GOOGLE_CALENDAR.md) |
| `spotify` | `providers/spotify` | PKCE 로그인, Web API 5초 폴링(위젯 표시 중에만). 위젯이 막 떴을 때·곡이 끝났을 때(`spotify_poll`)는 주기를 기다리지 않고, 제어 직후에는 바로 + **700ms 뒤 한 번 더** 읽는다(Spotify 가 상태 API 에 반영하는 데 수백 ms 걸린다). 진행 시간은 백엔드의 `fetched_at` 기준으로 공용 `SeekBar` 가 그린다. 시크(`spotify_control` `seek`)는 Premium 만 |
| `youtube` | `providers/media` | **YouTube Music**(지금 재생 중 리모컨) — 공식 API 가 없어 Windows 미디어 세션(SMTC)을 읽는다. 로그인·키 불필요. 위젯이 떠 있을 때만 읽고 **바뀌었을 때만** `media://update`(세션 **목록**). **언제 읽나: SMTC 변경 이벤트(세션·재생 상태·타임라인·곡 정보)가 오면 곧바로**(`media::wake`, 100ms 로 묶음), 이벤트로 읽는 간격은 최소 200ms, 위치가 흐른 만큼만 바뀌었으면(±400ms) 보내지 않는다(`same_session`) — 1초 주기는 이벤트를 안 보내는 앱을 위한 보험 — 주기만 있던 0.5.0 은 재생을 시작해도 시간 바가 늦게 움직였다. 어느 세션을 보일지는 프론트의 순수 함수 `youtube/session.ts::pickSession`(재생 중 > YT Music 앱 > YouTube 앱 > 시스템 현재 세션). **대시보드 자신(플레이어 위젯의 웹뷰, `deskboard`·`msedgewebview2`)은 늘 뺀다.** 브라우저 탭은 사이트를 알려 주지 않아 "YouTube 만" = YouTube 계열 앱 + 브라우저. 썸네일은 곡이 바뀔 때만 읽어 data URL(512KB 상한). 제어는 `media_control(app_id, toggle/next/previous)`, 시크는 `media_seek(app_id, position_ms)`(`TryChangePlaybackPositionAsync`, 타임라인 `StartTime` 기준) |
| `youtube-player` | `player.rs` | **위젯 안의 작은 브라우저** — youtube.com 을 그대로(검색·추천·재생목록·로그인). **웹뷰는 ▶ 시작을 눌러야 만든다**(설정 `autoStart`, 기본 끔 — 켜짐 상태는 저장하지 않아 앱을 켤 때마다 꺼진 채로, 상태 판정은 `phase.ts`). ⏻ 끄기는 숨기기와 달리 `player_close` 로 웹뷰를 닫는다(메모리 반환·재생 멈춤). youtube.com 은 iframe 을 거부하므로 메인 창에 **자식 웹뷰**를 붙인다(`Window::add_child`, tauri feature `unstable`). **그래서 Rust 에서 메인 창은 `get_window("main")` 으로 찾는다** — 웹뷰가 둘이 되면 `get_webview_window` 가 None 을 줘 히트 테스트·z-order·포커스 반환이 멈춘다(0.5.1-rc.1, 테스트가 막는다). 위젯은 자리(`.ytp-view`)만 비우고 `player_show/bounds/hide/close/nav` 로 웹뷰를 놓는다 — 위젯마다 명령을 **보낸 순서대로**(만들기가 숨기기보다 늦게 닿으면 편집 중에 튀어나온다). **최소 권한**: 원격 출처라 Tauri 가 앱 커맨드를 거부하고, 캐퍼빌리티에 `remote` 가 없어 플러그인도 못 쓴다. 최상위 이동은 https 의 유튜브·구글 도메인만(`player::is_allowed`), 나머지 링크·새 창은 기본 브라우저로. 네이티브 창이라 HTML 위에 그려진다 → **편집 모드·설정 패널·다이얼로그·겹치는 팝업 동안 숨긴다**(재생은 계속). **늘 PC 사이트다** — 모바일 UA(m.youtube.com)는 터치 전제라 마우스로 홈 피드가 안 눌리고 검색 화면이 깨졌다(rc.2, 옛 `view` 설정값은 무시). **소리**는 도구 줄의 🔊·막대(설정 `volume`/`muted`, 위젯마다) → `player_volume` 이 `eval` 로 `movie_player.setVolume` + `<video>` 에 건다. 유튜브가 다음 영상에서 제 값으로 되돌리므로 `initialization_script` 훅(`VOLUME_HOOK`)이 play·loadeddata 마다 다시 걸고, 새로 불러온 페이지에는 `on_page_load` 가 다시 건다(값은 숫자·불리언만 — `volume_script`). 메인 웹뷰는 자식 웹뷰의 입력 포커스를 모르므로, **커서가 플레이어 위면 포커스를 돌려주지 않는다**(`window.rs::FocusSnapshot.over_player`). 설정의 `url`(0.5.0 의 재생 링크)은 시작 페이지(`url.ts::startPage`) |
| `settings` | 없음 | 톱니바퀴 아이콘만 있는 정사각형(56×56). **클릭 = 설정 열기.** 편집 모드는 설정 "일반" 탭·편집 바 🔒·트레이에서 켜고 끈다(예전엔 톱니가 편집 토글이라 처음 쓰는 사람이 고장으로 여겼다) → `singleton` (항상 1개, 제거 불가, 로드 시 없으면 자동 추가·정사각형이 아니면 기본 크기로 보정) |
| `weather` | `providers/weather` | [Open-Meteo](https://open-meteo.com) — **키·가입 불필요**. 위젯이 떠 있을 때만 15분 폴링 — **위치마다 따로** 센다(`weather/places.rs`: 위젯 수·다음 시각). 이벤트에 `lat/lon` 이 실려 와 위젯은 자기 좌표 것만 받는다(`weather/match.ts`). 도시 검색은 `weather_search`(지오코딩, 역시 키 불필요) |
| `notes` | `providers/notes` | 메모·할 일. SQLite (`notes.sqlite`). 목록은 **위젯 인스턴스마다 독립** — 여러 개 띄워 용도별로 나눠 쓴다. 순서는 손잡이(⠿)를 끌어 바꾼다 — 계산은 `notes/reorder.ts`("어느 항목 **앞**에 둘지"로 말해 완료 항목을 숨겨 둔 목록에서도 숨은 것들이 제자리를 지킨다), 저장은 손을 뗄 때 `notes_reorder` 한 번. **지울 때**(`NotesRemoveFlow`) 보관(기본)/.md 내보내기/그냥 삭제 — 보관은 항목의 `instance_id` 를 `archive:<id>` 로 바꾸고 `archives` 표(가산 변경)에 이름을 남긴다. 되돌리기로 같은 id 가 돌아오면 위젯이 `notes_reclaim` 으로 되찾는다. 내보내기·그냥 삭제는 되돌리기 기회가 지난 뒤에야 `notes_purge`(`archive.ts::afterUndoWindow`). **새로 놓을 때**(`NotesAddFlow`)와 빈 위젯에서 보관본을 불러온다 |
| `playtime` | `providers/activity` | `playtime` 은 게임(분류 규칙)을 자동으로 세고, 그 밖의 프로그램은 설정의 `extra` 에 등록한 것만 더해 도넛으로 보여준다 — "게임만"과 "앱 전부"로 위젯을 나누면 같은 데이터를 두 번 보게 된다. 앞에 떠 있는 창의 실행 파일 이름만 **2초마다** 확인해 `activity.sqlite` 에 누적 — **창 제목은 저장하지 않는다.** 확인은 자주, 기록은 드물게(30초마다 한 번 flush) — 비싼 것은 Win32 호출이 아니라 SQL 이다. 더하는 값은 **실제로 흐른 시간**(`MAX_TICK` 으로 자름)이고, 전경이 대시보드 자신이거나 읽지 못한 경우(`Foreground::Ours`/`Unknown`)에는 **아무것도 하지 않는다** — 위젯을 클릭했다고 세던 구간을 끊으면 하루가 토막 난다. 입력이 3분 없으면 자리비움으로 보고 세지 않고, 대시보드 자신도 세지 않는다. 분류는 `resources/activity-rules.json` + 사용자 규칙(`rules` 테이블이 우선). **목록에 없는 게임은 기록은 되지만 위젯에서 걸러진다** — 그래서 두 길을 더 뒀다: ① 게임 설치 폴더(`steamapps\common`·`Epic Games`·`Riot Games`·`XboxGames` 등, `rules::looks_like_game_path`)에서 실행된 exe 는 처음 볼 때 `rules` 에 `game` 으로 넣는다(`set_rule_if_absent` — seed 와 사용자 선택이 우선, **경로는 판단에만 쓰고 저장하지 않는다**), ② "셀 프로그램 고르기"의 🎮 버튼(`activity_set_category`). `extra` 는 사람 이름("VS Code")도 받는다(`parseExtras` 가 exe 이름으로 바꾼다) |
| `github` | `providers/github` | 기여도 잔디(1년)·리뷰 요청·담당 이슈·미확인 알림, 그리고 등록한 저장소(8개)마다 열린 PR/이슈·내 차례인 것·그 저장소 알림·기본 브랜치 CI. **주기마다 호출은 두 번뿐** — GraphQL 하나(`parse::build_query`, 저장소는 `r0:` `r1:` 별칭으로 나란히)와 REST `/notifications` 하나(GraphQL 에 알림 API 가 없다). 저장소를 늘려도 호출 수는 그대로다. 위젯이 여럿이면 프론트가 목록을 합쳐 보내고(`github/active.ts`, 상한 8개는 합친 목록에) 각 위젯은 자기 저장소만 그린다. classic PAT 에 `repo`·`notifications`·**`read:user`**(잔디) 필요. PAT 는 **DPAPI 로 암호화**해 `github.dat` 에 (`providers/secrets`) |
| `folder` | `providers/folders` | 디스코드식 바로가기 폴더. 인스턴스당 실제 디렉터리 1개. **`settings.source` 가 두 가지를 가른다** — `managed`(전용 폴더를 `%APPDATA%/com.user.deskboard/folders/<instanceId>` 에 만들어 쓴다. `dir` 은 쓰지 않고 저장도 하지 않는다)와 `link`(사용자가 고른 기존 폴더. **없으면 만들지 않고** 위젯이 이유를 보여준다). 드롭 시 이동/복사, `IShellItemImageFactory` 로 아이콘 추출, `notify` 로 변경 감지. **새로 놓으면**(`FolderAddFlow`) "새 폴더 만들기(기본 `문서\Deskboard\<이름>`, `folder_create` — 이름 검증·겹치면 `(2)`)" 또는 "기존 폴더 연결" 을 고르고, 둘 다 `link`+`dir` 로 저장한다(옛 버전 호환). `managed` 는 예전 위젯용으로만 남는다. 펼친 팝업 아래에 경로와 [탐색기에서 열기](`folder_open_dir`) |

**위젯 안 배치는 크기 숫자 문턱을 쓰지 않는다** — 요소가 바뀌어도 맞도록 레이아웃이 정한다(`components/Fill.css`):
주인공(게이지·아트·도넛)은 남은 칸을 채우고, 덤 섹션은 `.fit-rest` + `core/useFitRest`(통째로 들어갈 때만, 아니면 칸째 접음),
판단이 필요하면 `core/useBox` 로 **실제 크기**를 재서 정한다(예: 캘린더 자동 보기 `calendar/fit.ts`).

새 위젯: [docs/ADDING_A_WIDGET.md](docs/ADDING_A_WIDGET.md) — 폴더 하나 + `registry.ts` 한 줄 (+ Provider).
`description`(한 줄)을 적으면 설정 "위젯" 탭의 추가 목록에 나온다 — 로그인·키가 필요하면 거기에 적는다.

### 첫 실행
- 기본 배치(`settings.ts::defaultInstances`)는 **로그인·키 없이 바로 값이 나오는 위젯만**: 시계·날씨·메모 | 캘린더 | 시스템 + 오른쪽 위 톱니.
  새 설치와 "기본 배치로 초기화" 에만 쓰고 기존 배치는 건드리지 않는다. 1366×728 에서도 겹치지 않음을 테스트로 지킨다.
- 안내 카드(`components/Onboarding`)는 `settings.json` 의 `onboarded` 가 거짓일 때만 뜬다. **키가 없는 옛 저장값은 참으로 본다**
  (`onboardedFrom`) — 업데이트한 기존 사용자에게 뜨지 않게. 설정 → 일반 → "시작 안내 다시 보기" 로 다시 부른다.

## 구조
```
src/                      React 프론트
├─ core/    theme.css(토큰) · settings.ts(zustand + plugin-store 영속) · ipc.ts(이벤트/커맨드 훅)
├─ components/  WidgetFrame(카드·이동·크기조절) · Canvas · SettingsPanel(Dialog + 탭: 모양/위젯/일반/정보·업데이트, 위젯별은 스키마 자동 폼) · Tabs · Onboarding · Gauge · Sparkline
└─ widgets/  registry.ts · types.ts · <id>/
src-tauri/src/
├─ lib.rs        플러그인·프로바이더·커맨드 등록
├─ window.rs     트레이 메뉴, 작업영역 맞춤, 히트영역 click-through, Win+D 제외
└─ providers/    mod.rs(Provider 트레이트 + all()) · <id>/
```

## 명령
```bash
npm run tauri dev      # 개발 실행 (Rust 변경 시 자동 재시작, 프론트는 HMR)
npm run typecheck      # tsc
npm test               # vitest
cd src-tauri && cargo test
npm run tauri build    # NSIS 설치 파일 → src-tauri/target/release/bundle/nsis/
```

## 배포·업데이트
- **저장소에는 소스만 올린다.** `v*` 태그를 밀면 `.github/workflows/release.yml` 이
  windows-latest 에서 **태그 = 세 파일 버전 확인** → 검사(typecheck·vitest·cargo test) → `tauri build` → 서명 → 릴리스에
  `*-setup.exe` · `.sig` · `latest.json` 을 붙인다. 절차는 [docs/RELEASE.md](docs/RELEASE.md).
- 앱은 `tauri-plugin-updater` 로 `releases/latest/download/latest.json` 을 본다
  (`tauri.conf.json` 의 `plugins.updater`). 확인은 **시작 8초 뒤 한 번**과 설정에서 누를 때뿐 —
  주기적으로 긁지 않는다 (`core/updater.ts`, 설정 패널의 "업데이트" 섹션).
  상태는 zustand 스토어라 어디서나 읽는다 — 새 버전이 있으면(`available`/`ready`) 톱니 위젯 모서리·편집 바
  "⚙ 설정"·설정 패널 "업데이트" 제목에 강조색 6px 점(`components/UpdateDot`)이 뜬다. 애니메이션 없음.
  DEV 에서는 콘솔의 `__updater.setState({state:{kind:"available",version:"9.9.9",notes:""}})` 로 흉내 낸다.
- 업데이터 플러그인은 **release 빌드에서만** 건다 (`lib.rs`). 개발 실행의 버전은 설치본과
  무관해서, 걸어 두면 `tauri dev` 가 매번 자기를 업데이트하겠다고 나선다. 프론트도
  `UPDATER_ENABLED` 로 DEV 에서는 확인을 건너뛴다.
- **설치 전에 실행 중인 앱을 끝낸다** (`src-tauri/nsis-hooks.nsh`, `nsis.installerHooks`).
  덮어 설치는 옛 버전의 언인스톨러를 먼저 돌리는데, 그때 `deskboard.exe` 가 잠겨 있으면
  "기존 버전을 제거할 수 없습니다" 로 멈춘다 — 자동 시작이 켜져 있으니 사실상 항상 그렇다.
  창이 트레이에만 있어 "닫아 주세요" 안내로는 빠져나갈 수 없으므로 훅에서 `taskkill` 한다.
  **실제로 구해 주는 것은 `NSIS_HOOK_PREUNINSTALL` 쪽이다** — 덮어 설치는 새 설치본이 옛
  언인스톨러를 먼저 `ExecWait` 하고 그게 실패하면 멈추므로, 훅은 **이미 깔려 있던 버전**의
  것이 돈다. 그래서 이 기능은 0.3.0 이 깔린 **다음** 설치부터 효과가 난다.
- 서명 키는 `%USERPROFILE%\.tauri\deskboard.key` (저장소 밖). 공개 키만 `tauri.conf.json` 에
  있고, CI 는 `TAURI_SIGNING_PRIVATE_KEY` 시크릿으로 서명한다. **개인 키를 잃으면 이미 깔린
  앱들이 새 릴리스를 거부한다** — 사용자가 설치 파일로 한 번 덮어써야 복구된다.

## 시작/종료
- 자동 시작: `autostart.rs::sync` 가 시작 시 `settings.json` 의 `v1.autostart`(기본 true) 에 맞춰 HKCU Run 값을 enable/disable (enable 은 현재 exe 경로로 덮어써 교정). **debug 빌드는 절대 등록하지 않고**, Run 값이 `\target\debug|release\` 를 가리키면 지운다. 설정 토글은 `settings.ts::setAutostart`.
- 단일 인스턴스: `tauri-plugin-single-instance` — release 빌드에서만. 두 번째 실행은 기존 창 `show()` 후 종료.
- 트레이 종료: `ui://quit` 이벤트로 프론트가 설정을 즉시 저장한 뒤 400ms 후 `app.exit`.

## 창 동작
- 창은 항상 완전 투명(OS 블러 없음). 카드만 CSS `--surface` 로 그린다.
  모양은 `<html>` 의 세 속성이 결정한다 (`settings.ts::applyTheme`):
  `data-theme-mode`(translucent|solid) · `data-palette`(dark|light, 설정의 `auto` 는 OS 테마 추종) ·
  `data-card-style`(glass|minimal|borderless|none).
  카드 불투명도·모서리 반경·**테두리 진하기·두께·색**은 설정 슬라이더 →
  `--surface-alpha`/`--radius`/`--border-k`/`--border-w`. `--border-k`(0~1)는 팔레트별 기준
  알파에 섞여 `--border` 와 `--card-highlight` 를 함께 진하게 한다 — 기본 0.65 로, 배경화면
  위에서 카드 경계가 묻히지 않는 값이다. 두께(`--border-w`, 1~6px)는 **따로 둔다** —
  얇고 진한 선과 두껍고 은은한 선은 다른 모양이다.
  테두리 **색**(`borderColor`: auto/accent/#hex, `core/borderColor.ts`)은 카드 테두리(`--card-border-color`)만 바꾸고
  버튼·입력란이 쓰는 `--border` 는 그대로 둔다. 진하기는 고른 색에도 적용된다(25~100% 로 섞음).
  `:root` 에서 계산한 `var(--accent)` 는 전역 색으로 굳으므로, 위젯별 강조색이 있는 위젯의 "강조색" 테두리는
  `WidgetFrame` 이 요소에 직접 칠한다(`widgetBorderColorCss`).
- 창은 선택 모니터의 작업영역(`GetMonitorInfoW.rcWork`) 전체를 덮는다 (`window.rs::fit_to_work_area`, 2초마다 변화 감지). 위젯 좌표 = 작업영역 좌표.
- **z-order 는 불변식 하나로 관리한다 — 바탕화면 바로 위, 나머지 앱 아래**
  (`window.rs::enforce_z_order`). Win+D 가 Progman 을 끌어올리면 다시 그 위로 돌아간다.
  창은 평범한 최상위 창이라 DWM 알파 합성·포커스·IME 가 모두 정상이다.
  - **`SetWindowPos` 의 두 번째 인자를 조심할 것.** `hWndInsertAfter` 는 "positioned window
    **앞에 올** 창"이다 — 우리는 그 창 **바로 아래**로 간다. 그래서 `SetWindowPos(me, 바탕화면)`
    은 바탕화면 *밑에* 묻는다. 이걸 "바로 위로 올린다"고 착각한 채 오래 썼고, **올리는 쪽이
    한 번도 작동하지 않은 진짜 이유**가 이것이었다. 바로 위로 가려면
    `GetWindow(바탕화면, GW_HWNDPREV)` 를 대상으로 준다.
  - 훅(`SetWinEventHook`, `EVENT_SYSTEM_FOREGROUND`~`EVENT_SYSTEM_MINIMIZESTART`)은 **신호로만**
    쓴다. 셸은 전경을 먼저 바꾸고 **그 다음에** Progman 을 올리므로(실측: 훅이 뜬 시점에
    `desktop_above` 는 아직 false), 훅에서 한 번 고쳐 봐야 곧 덮인다. 훅은 **버스트**를 켜고
    (`arm_burst`) 실제 교정은 루프가 한다. Win+D 는 창을 하나씩 최소화하므로 매 단계가 버스트를
    갱신한다 — 창이 많은 기계에서는 저절로 길어져 상수를 손으로 맞출 필요가 없다.
  - **주기는 동적이다**: 평소 50ms, 버스트 중 16ms(≈한 프레임). 깜빡임은 *얼마나 자주 고치느냐*가
    아니라 *잘못된 상태가 얼마나 오래 유지되느냐*다 — 화면은 프레임마다 합성되므로 그 안에
    되돌리면 아예 그려지지 않는다. 실측: 200ms → 1.5초 내내 어긋남(사실상 상시), 16ms → 15~49ms.
    **8ms 까지 내리지는 않는다** — 그 속도면 셸의 "바탕화면 보기" 절차에 끼어들어 Win+D 가
    8회 중 1~2회 통째로 씹혔다. 유휴 CPU 는 1.30% 로 원래 수준 그대로다.
  - 싼 검사(`first_window_below`)가 매 틱의 비용을 떠받친다 — `EnumWindows` 대신 `GW_HWNDNEXT`
    로 아래로 몇 걸음만 내려가 "바로 아래가 바탕화면인가" 만 묻는다. 깨졌을 때만 `scan_z` 를 돈다.
    두 가지를 빠뜨리면 검사가 **영영 거짓**이 되어 쉬지 않고 헛교정을 돌린다 (둘 다 실측으로 당함):
    **다른 가상 데스크톱의 창**(DWM cloaked — `IsWindowVisible` 이 참이라 안 거르면 끼어 있는 것처럼
    보인다)과 **Progman 이 `WS_EX_TOOLWINDOW` 를 달고 있다는 것**(도구 창을 먼저 걸러내면 정작
    찾던 바탕화면을 건너뛰고 목록 끝까지 간다 — 클래스를 **먼저** 본다).
  - 같은 자리를 노리는 다른 바탕화면 위젯 앱(Rainmeter 등)과 무한히 싸우지 않도록, 고쳐도
    소용없는 일이 두 번 연속이면 버스트를 켜지 않는다 (`INEFFECTIVE`).
  - **전경이 우리일 때는 내리지 않는다** — 위젯 클릭으로 얻은 포커스와 싸우지 않기 위해서다.
    애초에 올라오지도 않는다: 클릭 활성화가 창을 z 맨 위로 올리는 일은 우리 창의
    `WM_WINDOWPOSCHANGING` 으로 오므로, 거기서 `SWP_NOZORDER` 를 붙인다 (`window.rs::hold_z_proc`,
    `SetWindowSubclass`). **활성화·포커스·IME 는 그대로이고 올라가는 것만 빠진다.** 잠금 상태
    (히트 영역 켜짐)에서만 막고, 우리 자신의 교정(`enforce_z_order`)은 `OWN_Z_MOVE` 로 통과시킨다.
  - **그래서 패널·다이얼로그·편집 모드가 열릴 때는 직접 올린다** (`set_hit_regions` 의 켜짐→꺼짐 전이,
    `z_on_hit_change` → `raise_for_modal`, 닫히면 `lower_to_desktop`). 클릭 순간엔 아직 잠금이라 위 차단에
    걸려 창이 바닥에 남고, 화면 가운데의 설정 패널이 앱 창 뒤에 숨었다 — 0.4.4 의 "톱니가 안 눌린다".
  탈락한 시도들은 `window.rs` 의 "Win+D 에서 살아남기" 머리말에 실측과 함께 남겨 두었다 —
  `WS_MINIMIZEBOX` 제거(이미 적용돼 있어 무의미) · topmost(이 창에서 `WS_EX_TOPMOST` 가 안 켜짐) ·
  `SetParent`(자식 창은 DWM 알파 합성을 못 받아 아이콘이 사라짐) ·
  **소유자(owner) 지정**(Win+D 는 풀리지만 활성화까지 끌고 와 셸의 `ToggleDesktop` 방향 판정이
  멈추고 한/영이 죽는다) · **`visible_apps == 0` 으로 "바탕화면 보기" 판정하기**(끝내 최소화되지
  않는 창이 하나만 있어도 영영 거짓. 지금 설계는 이 판정을 **아예 하지 않는다** — 불변식이
  깨졌는지만 묻는다).
- `alwaysOnBottom` 은 **끈다**(`tauri.conf.json`). 맨 아래로 두면 바탕화면 밑으로 깔린다.
  `exclude_from_show_desktop`(`WS_MINIMIZEBOX` 제거)과 2초마다의 `IsIconic` →
  `SW_SHOWNOACTIVATE` 는 최소화에 대한 보험으로 남겨 둔다.
- **칠 것이 없는 위젯을 눌렀을 때는 키보드 포커스를 돌려준다** (`window.rs::give_focus_back_if_idle`).
  대시보드가 전경이 되면 Windows 는 IME 를 이쪽으로 옮기는데, 입력 요소가 없으면 Chromium 이
  "여기엔 입력이 없다" 고 알려 표시기가 **"IME 를 사용하지 않습니다"** 가 된다. 그대로 남으면
  한/영 키가 갈 곳을 잃는다 — 시계를 한 번 눌렀을 뿐인데 다른 앱에서 한글이 안 쳐진다.
  - 프론트엔드(`App.tsx`)가 **대시보드가 키보드를 쓰는 중인지**(`core/focus.ts::keyboardWanted`)
    `ui_set_keyboard_wanted` 로 알려 준다. 그게 참이면 포커스를 그대로 둔다. 입력 요소 포커스만이
    아니다 — **편집 모드·설정 패널·열린 팝업**(`useDismiss` 가 저절로 센다)도 Esc 를 받아야 하므로
    참이다. 입력 요소만 보면 Esc(선택 해제 → 잠금, 팝업 닫기)가 0.25초 뒤 다른 앱으로 갔다.
    이 값은 **프론트가 유일한 진실 원천**이다 — 훅이 지우면 편집 중에 다른 앱을 다녀왔을 때 프론트는
    상태가 그대로라 다시 알리지 않는다.
  - 판단은 전경을 얻을 때(훅)와 **이 값이 참 → 거짓으로 바뀔 때** 예약한다. 앞의 것만 있으면
    입력란에서 치다가 같은 창의 시계를 눌렀을 때 전경이 이미 우리라 영영 판단하지 않는다.
  - **250ms 기다렸다가 판단한다.** 창이 먼저 활성화되고 웹뷰의 포커스 이벤트는 몇 ms 뒤에 온다 —
    즉시 판단하면 정당한 입력란 클릭까지 되돌려 버린다.
    실측: 위젯 클릭 시 82ms 에 전경을 얻었다가 290ms 에 반환, 입력란 클릭 시에는 계속 유지.
  - **`WS_EX_NOACTIVATE` 로 막는 방식은 쓸 수 없다** (실측). 활성화는 확실히 막히지만 클릭이
    DOM 포커스도 잡지 못해 텍스트 입력이 통째로 죽는다 — 입력란을 누르고 쳐도 글자가 안 들어갔다.
  - 돌려줄 대상은 훅이 기억한 "우리가 아니었던 마지막 전경 창"이다. 바탕화면·작업표시줄은
    제외한다 — 거기로 돌려주면 IME 가 다시 갈 곳을 잃는다. **우리 프로세스의 창**(트레이 메뉴용
    숨은 창·파일 대화상자)도 기억하지 않는다 — 숨은 창이 기억되면 반환이 조용히 취소됐다.
  - 판정은 순수 함수 `focus_decision` 이다(테스트 있음). **잘못 돌려주는 쪽이 더 나쁘므로** 다음은
    아무것도 하지 않는다: 직전 전경이 바탕화면이었다(옛 앱이 튀어나온다), 대상이 최소화됐다
    (`IsWindowVisible` 은 최소화된 창에도 참 — Win+D 로 치운 앱을 깨운다), 대상이 cloaked 다
    (다른 가상 데스크톱으로 넘어간다). 마우스 버튼이 눌려 있으면(드래그 중) 100ms 씩 미룬다.
- **클릭 통과는 tao 의 `set_ignore_cursor_events` 로 켜지 않는다** (`window.rs::set_click_through`). tao 는 켜고 끌 때마다
  `GWL_STYLE` 을 통째로 다시 쓰며 `WS_CAPTION` 을 넣고 `SWP_FRAMECHANGED` 를 보낸다 — 레이어드 창이라 user32 가 옛 모양
  제목 표시줄을 그려, 위젯을 드나들 때 창 윗부분이 깜빡이거나(rc.2) 창 전체에 테두리가 남았다(rc.3). 그래서
  `WS_EX_TRANSPARENT | WS_EX_LAYERED` 두 비트만 직접 바꾸고, **매 틱 실제 스타일과 비교**해 누가 되살린 `WS_CAPTION`·`WS_THICKFRAME` 은 걷어 낸다.
  `WM_NCACTIVATE` 는 lParam −1 로 넘겨 활성화 때 제목 표시줄을 다시 그리지 않게 한다(`hold_z_proc`).
- 히트 영역 click-through (`window.rs::start_hit_test`): 잠금 상태에서 커서가 위젯 사각형 밖이면 클릭 통과(`set_click_through`) → 빈 영역 클릭이 바탕화면 아이콘으로 통과. 프론트가 `set_hit_regions` 로 사각형을 보낸다 (편집 모드·설정 패널 열림 = 비활성).
- **재생 시간 바는 `components/SeekBar` 하나**(YouTube Music·Spotify). 계산은 `core/seek.ts`(순수, 테스트 있음):
  보간 · 클릭/드래그/키보드(←→ 5초) 시크 · **낙관적 시크** — 누른 자리로 먼저 그리고, 앱이 옮겼다는 값(목표 ±1.5초)이
  오거나 2.5초가 지날 때까지 옛 위치는 무시한다. 실패하면 서버 값으로 돌아가고 오류를 보인다. 갱신은 250ms + CSS
  `transition: transform 250ms linear`(rAF 로 매 프레임 그리지 않는다 — 상시 떠 있는 위젯이다), 점프(시크·새 곡)는 애니메이션 없이.
- 팝업·메뉴 닫기는 `core/dismiss.ts::useDismiss` (창 안 바깥 클릭 + 히트 영역 밖 클릭 `hit://outside-press` + Esc).
  "밖" 은 위젯 사각형 밖 **또는 커서 밑 창이 우리가 아님**(`cursor_over_us`)이다 — 사각형만 보면 위젯을 덮은 앱 창을 눌러도 팝업이 안 닫혔다. 창 `blur` 는 always-on-bottom 창에서 클릭 직후에도 발생하므로 쓰지 않는다. 위젯 밖으로 튀어나오는 팝업은 `setOverlayRect` 로 히트 영역 등록.
- 편집 모드의 **다중 선택**: 빈 곳 드래그(마키) 또는 Ctrl/Shift 클릭으로 고르고, 하나를 끌면 전부 같은 만큼 움직인다
  (`core/layout.ts` — 격자 맞춤은 끄는 위젯에만 적용하고 그 차이를 전부에 더한다. 각자를 따로 맞추면 간격이 무너진다.
  경계 보정도 묶음 전체로 본다). 원위치는 드래그를 **시작할 때** 찍는다 — 매 프레임 현재 좌표에 더하면 반올림 오차가 쌓인다.
  선택은 저장하지 않고 잠그면 비운다. Esc 는 선택 해제 → 잠금 순으로 한 단계씩.
- 내용 자동 맞춤: zoom = `contentScale()`(기본 크기 대비 **면적** 비율의 제곱근 `areaScale`, 0.6~2.5, autoScale 꺼지면 1 — 짧은 변 비율이면 세로·정사각 카드가 글자는 작고 위아래가 비었다) × 넘침 보정(`WidgetFrame` 이 body 의 scroll/client 비율을 재서 넘치면 축소). 내용이 잘리지 않음을 보장. 위젯은 배율을 뺀 `size` 를 받는다.
  내용 여백(`--wpad`)도 카드 크기를 따라간다(짧은 변의 7%, 6~14px). **배율로 나눠서 넣는다** —
  여백은 body 안에 있어 `zoom` 과 함께 커지므로, 안 그러면 크게 키운 위젯만 테두리가 뚱뚱해진다.
- 크기 조절은 **네 변 + 네 모서리 여덟 방향**이다 (`core/layout::resizeBox`, `WidgetFrame` 의
  `.widget-resize.r-*`). 끄는 변만 옮기고 반대쪽 변은 시작 자리에 고정한다 — 왼쪽/위를 끌면
  `x`/`y` 가 함께 줄어든다. 격자 맞춤은 **끄는 변의 화면 좌표**에 건다(크기에 걸면 반대쪽 변이
  격자에서 떨어진다). 손잡이 띠는 카드 **안쪽**으로 깐다 — 바깥으로 내밀면 히트 영역
  (`set_hit_regions`, 위젯 사각형 그대로)을 벗어나 클릭이 통과한다.

## 규칙
- 색상·타이포는 `core/theme.css` 의 CSS 변수만 쓴다. 하드코딩 금지.
  - 색: `--accent --text --text-dim --surface --surface-strong --border --ok --warn --danger`
    `--fill/--fill-hover/--fill-active`(표면 위 채움) `--track`(빈 진행바) `--shadow-card/--shadow-pop` `--scrim`
    `--on-light`(밝은 브랜드색 위 글자, 고정) `--on-text`(`--text` 를 배경으로 깔았을 때의 글자색, 팔레트마다 뒤집힘)
  - 타이포: `--fs-value/-title/-sub/-label/-meta/-micro`, `--fw-value/-title/-bold/-label`
  - 모션: `--ease --dur --dur-fast` (`prefers-reduced-motion` 은 theme.css 가 전역으로 처리)
- 위젯은 서로 import 하지 않는다. `core/`, `components/` 만.
- **위젯 하나의 렌더 오류는 그 위젯 안에 갇힌다** (`components/ErrorBoundary.tsx` — `WidgetFrame` 이 감싼다,
  설정이 바뀌면 다시 그려 본다). 위젯 밖 오류는 `AppErrorBoundary`(main.tsx)가 왼쪽 위 카드로 받는다.
- 확인·선택은 네이티브 `confirm()` 대신 **`components/Dialog`** (포커스 이동·가두기·Esc·배경 클릭 닫기).
  떠 있는 동안 `core/modal.ts` 가 세어 히트 영역을 끄고 키보드를 쥔다 — 직접 셀 필요 없다.
  되돌릴 수 있는 일은 묻지 말고 하고 **`core/toast.ts::showToast` 로 "되돌리기"** 를 준다.
- **위젯 삭제는 `requestRemove`** 로 부른다 (`removeWidget` 직접 호출 금지). 위젯은 `WidgetDefinition` 에
  `removeFlow`(지우기 전 단계: 보관·내보내기)와 `addFlow`(추가 직후 단계: 폴더 연결/새로 만들기)를 둘 수 있다.
  되돌리기는 **같은 id** 로 되살리므로 그 위젯의 데이터(메모·폴더)가 이어진다.
- **CSP 가 켜져 있다** (`tauri.conf.json`). 이미지는 `self`·`data:`·`blob:`·Spotify CDN 만. iframe(`frame-src`)은 `'none'` — YouTube 플레이어는 iframe 이 아니라 자식 웹뷰다(이 CSP 는 그 웹뷰에 걸리지 않는다). 새 외부 이미지 호스트는
  `img-src` 에 더한다. 개발 실행(`devCsp: null`)에는 걸리지 않으므로 **CSP 문제는 설치본에서만 보인다** —
  외부 자원을 더했으면 `npm run tauri build` 결과로 확인한다. `style-src` 에는 Tauri 의 nonce 주입을 끈다
  (`dangerousDisableAssetCspModification`) — nonce 가 있으면 `'unsafe-inline'` 이 무시된다.
- 백엔드를 켜고 끄는 토글(`*_set_active` 류)은 **`core/ipc.ts::invokeInOrder`** 로 보낸다.
  `invoke` 는 도착 순서를 보장하지 않는데, StrictMode 가 effect 를 마운트→언마운트→마운트로
  돌리면 `true → false → true` 가 연달아 나간다. `false` 가 마지막에 닿으면 기능이 꺼진 채로
  남는다 — 실제로 활동 추적이 이렇게 통째로 죽어 있었다.
- Provider 는 `start()` 에서 즉시 반환하고 백그라운드에서 `app.emit("<id>://update", ..)`.
- 외부 자원(OS 센서, 파일, API)은 트레이트로 추상화 (`SensorSource`, `CalendarSource`), 테스트는 Fake/픽스처로.
- 커맨드 오류는 `Result<_, String>` 사용자 메시지.
- 편집 모드(잠금 해제)는 저장하지 않는다. 시작 시 항상 잠김.
- 설정 저장 위치: `%APPDATA%/com.user.deskboard/`
  - `settings.json` (레이아웃·테마·모니터) · `calendar.sqlite` · `notes.sqlite` · `activity.sqlite`
  - `github.dat` · `spotify.dat` · `claude.dat` · `google.dat` — 토큰은 전부 `providers/secrets`(Windows DPAPI, 현재 계정으로만
    복호화)를 거친다. 0.4.x 의 평문 `spotify.json`/`claude.json` 은 처음 읽을 때 `secrets::load_migrating` 이
    암호화 파일로 옮기고 **평문을 지운다**(백업 없음 — 이전 버전으로 롤백하면 두 서비스는 다시 로그인).
  - `pricing.json` / `activity-rules.json` — 있으면 기본값을 덮어쓴다 (선택).

## 알려진 제약
- CPU 온도는 Windows 사용자 모드에서 직접 읽을 수 없다 → LibreHardwareMonitor 를 실행(웹서버 8085 켬)해야 표시된다.
- Spotify 재생 제어는 Premium 계정만. 푸시 API 가 없어 5초 폴링.
- 반투명은 기본적으로 카드 표면의 알파값(`--surface-alpha`)일 뿐이다.
- **배경화면 블러는 없다** (0.5.0 에서 제거). 예전엔 `providers/wallpaper` 가 바탕화면을
  `PrintWindow` 로 찍어 블러한 스냅샷을 카드 뒤에 깔았는데, 스냅샷이라 라이브 배경화면
  (Wallpaper Engine 등)을 2~10초 늦게 따라가 카드만 딴 그림을 보였다. 대안을 검토하고 접었다:
  - **아크릴**(`SetWindowCompositionAttribute`/`window-vibrancy`)은 **창 전체**에 걸린다 —
    우리 창은 작업영역 전체라 바탕화면 전체가 뿌옇게 된다. 카드 모양으로 자르려면
    `SetWindowRgn` 인데, 영역은 안티앨리어싱이 없어 둥근 모서리가 계단지고 위젯 이동·팝업마다
    다시 깎아야 한다. 비공개 API 이고 Win10/11 초기 빌드에서 이동·크기 조절 시 느리다고 알려져 있다.
  - **Mica** 는 배경화면 *파일*의 색만 우려낸다 — 라이브 배경화면을 따라가지 않는다.
  - 스냅샷 주기를 줄이면 상시 CPU 가 다시 오른다(처음 구현이 6.35%).
  그래서 카드는 반투명 표면(`--surface-alpha`)만 그리고 뒤의 바탕화면이 그대로 비친다.
  옛 저장값의 `blurStrength` 는 `settings.ts::persistedFrom` 이 버린다(`REMOVED_KEYS`).
