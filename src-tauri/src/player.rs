//! YouTube 플레이어 위젯 — 위젯 자리에 겹쳐 띄우는 **작은 브라우저**(자식 웹뷰).
//!
//! **왜 iframe 이 아닌가.** youtube.com 은 `X-Frame-Options` 로 다른 사이트 안에 들어가길 거부한다.
//! 임베드 플레이어(youtube-nocookie)는 검색·추천·로그인이 없고 퍼가기를 막은 영상은 못 튼다(0.5.0).
//! 그래서 메인 창 안에 별도 웹뷰를 하나 더 붙여(`Window::add_child`, tauri `unstable`) 사이트를 그대로 연다.
//!
//! **최소 권한.**
//! - 이 웹뷰의 페이지는 원격 출처라 Tauri 가 앱 커맨드를 거부한다(tauri 2.11 의 원격 출처 차단),
//!   플러그인 권한도 `capabilities/default.json` 에 `remote` 를 두지 않았으므로 없다 — 파일·설정·토큰에 닿지 못한다.
//! - 최상위 이동은 유튜브·구글(로그인) 주소만 허용한다(`is_allowed`). 그 밖의 링크와 새 창은 기본 브라우저로 넘긴다.
//!
//! **한계.** 네이티브 웹뷰라 HTML 위에 그려진다 — 위에 겹치는 팝업·설정 패널을 가린다. 그래서 프론트가 편집 모드·
//! 다이얼로그·겹치는 팝업 동안 숨긴다(`widgets/youtube-player/YouTubePlayer.tsx`). 둥근 모서리로 자를 수 없어 카드
//! 여백 안쪽에 둔다.

use serde::Deserialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Runtime, Url, Webview, WebviewBuilder, WebviewUrl};
use tauri_plugin_opener::OpenerExt;

const LABEL_PREFIX: &str = "ytp-";
pub const HOME: &str = "https://www.youtube.com/";
// 모바일 화면(m.youtube.com, 0.5.1-rc.2)은 뺐다 — 터치를 전제로 한 사이트라 마우스로는 홈 피드가 눌리지
// 않고 검색 화면이 깨졌다. PC 사이트는 좁은 폭(260px~)에서도 한 줄 목록으로 잘 접힌다.

/// 라벨 → 값. 처음 쓸 때 만든다(`static` 에는 `HashMap::new` 를 둘 수 없다).
type Table<T> = Mutex<Option<HashMap<String, T>>>;

/// 위젯(`ytp-<id>`)마다 지금 떠 있는 웹뷰의 라벨. 시작 페이지가 바뀌면 닫고 다시 만드는데,
/// 닫기는 비동기라 **같은 라벨로 곧바로 만들면 "이미 있는 라벨"** 로 실패한다 — 그래서 만들 때마다 번호를 붙인다.
static VIEWS: Table<String> = Mutex::new(None);
/// 위젯마다 원하는 소리 크기. 페이지를 새로 불러올 때마다 다시 건다.
static VOLUMES: Table<Volume> = Mutex::new(None);
static GENERATION: AtomicU32 = AtomicU32::new(0);
/// 보이는 웹뷰의 화면 사각형(물리 px, 화면 좌표) — 포커스 반환 판단에 쓴다(`window.rs`).
static RECTS: Table<(i32, i32, i32, i32)> = Mutex::new(None);

/// 위젯 안에서 웹뷰가 차지할 자리(메인 웹뷰의 CSS px = 논리 px).
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// 위젯의 소리 조절(0~100, 음소거). 유튜브 화면의 것과 별개로 위젯 도구 줄에서 바꾼다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct Volume {
    pub level: u8,
    pub muted: bool,
}

/// 페이지에 한 번 까는 훅: 동영상이 재생·로드될 때 원하는 소리 크기를 다시 건다
/// (유튜브는 다음 영상으로 넘어갈 때 자기 값으로 되돌린다). 값은 `volume_script` 가 넣는다.
const VOLUME_HOOK: &str = r#"(function(){if(window.__dbHook)return;window.__dbHook=1;
window.__dbSet=function(){var s=window.__dbVol;if(!s)return;
var p=document.getElementById('movie_player');
if(p&&p.setVolume){try{p.setVolume(s.v);if(s.m)p.mute();else p.unMute();}catch(e){}}
document.querySelectorAll('video,audio').forEach(function(el){el.volume=s.v/100;el.muted=s.m;});};
function on(e){if(e.target instanceof HTMLMediaElement)window.__dbSet();}
document.addEventListener('play',on,true);document.addEventListener('loadeddata',on,true);})();"#;

/// 원하는 값을 넣고 곧바로 건다. 값은 숫자·불리언만 들어가므로 따로 이스케이프할 것이 없다.
pub fn volume_script(v: Volume) -> String {
    format!("{VOLUME_HOOK}window.__dbVol={{v:{},m:{}}};window.__dbSet();", v.level.min(100), v.muted)
}

impl Bounds {
    fn valid(&self) -> bool {
        [self.x, self.y, self.w, self.h].iter().all(|v| v.is_finite()) && self.w >= 1.0 && self.h >= 1.0
    }
}

/// 최상위로 열어도 되는 주소: https 의 유튜브·구글(로그인·동의·캡차) 도메인, 그리고 빈 페이지.
pub fn is_allowed(url: &Url) -> bool {
    match url.scheme() {
        "about" => url.as_str() == "about:blank",
        "https" => url.host_str().map(host_allowed).unwrap_or(false),
        _ => false,
    }
}

fn host_allowed(host: &str) -> bool {
    let h = host.to_ascii_lowercase();
    const DOMAINS: [&str; 5] = ["youtube.com", "youtu.be", "youtube-nocookie.com", "google.com", "google.co.kr"];
    DOMAINS.iter().any(|d| h == *d || h.ends_with(&format!(".{d}")))
}

/// 위젯 인스턴스 id → 웹뷰 라벨. 라벨에 들어갈 수 있는 글자만 받는다.
fn label_for(id: &str) -> Result<String, String> {
    let ok = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok { Ok(format!("{LABEL_PREFIX}{id}")) } else { Err("위젯 id 가 올바르지 않습니다".into()) }
}

/// 시작 주소. 허용되지 않거나 읽을 수 없으면 홈.
pub fn start_url(url: &str) -> Url {
    Url::parse(url.trim()).ok().filter(is_allowed).unwrap_or_else(|| Url::parse(HOME).expect("상수"))
}

fn with_map<T, R>(m: &Table<T>, f: impl FnOnce(&mut HashMap<String, T>) -> R) -> Option<R> {
    m.lock().ok().map(|mut g| f(g.get_or_insert_with(HashMap::new)))
}

/// 화면 좌표 `(x, y)` 가 보이는 플레이어 위인가. 이 위를 눌러 얻은 포커스는 돌려주지 않는다 —
/// 유튜브 검색창에 치는 중일 수 있다(메인 웹뷰는 자식 웹뷰의 입력란 포커스를 알 수 없다).
pub fn point_over_player(x: i32, y: i32) -> bool {
    with_map(&RECTS, |r| r.values().any(|&(l, t, w, h)| x >= l && y >= t && x < l + w && y < t + h)).unwrap_or(false)
}

fn record_rect<R: Runtime>(app: &AppHandle<R>, label: &str, b: Bounds) {
    let Some(win) = app.get_window("main") else { return };
    let (Ok(pos), Ok(scale)) = (win.inner_position(), win.scale_factor()) else { return };
    let rect = (
        pos.x + (b.x * scale).round() as i32,
        pos.y + (b.y * scale).round() as i32,
        (b.w * scale).round() as i32,
        (b.h * scale).round() as i32,
    );
    with_map(&RECTS, |r| r.insert(label.to_string(), rect));
}

fn forget_rect(label: &str) {
    with_map(&RECTS, |r| r.remove(label));
}

fn open_external<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if !matches!(url.scheme(), "http" | "https") {
        return; // javascript:, file: 등은 열지 않는다
    }
    if let Err(e) = app.opener().open_url(url.as_str(), None::<&str>) {
        log::warn!("기본 브라우저로 열지 못했습니다: {e}");
    }
}

fn find<R: Runtime>(app: &AppHandle<R>, key: &str) -> Option<Webview<R>> {
    app.get_webview(&with_map(&VIEWS, |m| m.get(key).cloned()).flatten()?)
}

fn wanted_volume(key: &str) -> Option<Volume> {
    with_map(&VOLUMES, |m| m.get(key).copied()).flatten()
}

/// 웹뷰를 닫고 잊는다.
fn discard<R: Runtime>(app: &AppHandle<R>, key: &str) -> Result<(), String> {
    forget_rect(key);
    let wv = find(app, key);
    with_map(&VIEWS, |m| m.remove(key));
    match wv {
        Some(wv) => wv.close().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

fn place<R: Runtime>(wv: &Webview<R>, b: Bounds) -> Result<(), String> {
    wv.set_position(LogicalPosition::new(b.x, b.y)).map_err(|e| e.to_string())?;
    wv.set_size(LogicalSize::new(b.w, b.h)).map_err(|e| e.to_string())
}

fn create<R: Runtime>(app: &AppHandle<R>, key: &str, url: Url, b: Bounds) -> Result<Webview<R>, String> {
    let win = app.get_window("main").ok_or("메인 창이 없습니다")?;
    let label = format!("{key}-{}", GENERATION.fetch_add(1, Ordering::Relaxed));
    let nav_app = app.clone();
    let popup_app = app.clone();
    let popup_key = key.to_string();
    let load_key = key.to_string();
    let builder = WebviewBuilder::new(&label, WebviewUrl::External(url))
        // 페이지를 새로 불러올 때마다(새로고침·홈) 위젯의 소리 크기를 다시 건다.
        .initialization_script(VOLUME_HOOK)
        .on_page_load(move |wv, payload| {
            if payload.event() == PageLoadEvent::Finished {
                if let Some(v) = wanted_volume(&load_key) {
                    let _ = wv.eval(volume_script(v));
                }
            }
        })
        .on_navigation(move |u| {
            if is_allowed(u) {
                return true;
            }
            open_external(&nav_app, u);
            false
        })
        // 새 창(target=_blank·window.open): 유튜브 안이면 이 웹뷰에서, 밖이면 기본 브라우저에서.
        .on_new_window(move |u, _features| {
            if is_allowed(&u) {
                if let Some(wv) = find(&popup_app, &popup_key) {
                    let _ = wv.navigate(u);
                }
            } else {
                open_external(&popup_app, &u);
            }
            NewWindowResponse::Deny
        });
    let wv = win
        .add_child(builder, LogicalPosition::new(b.x, b.y), LogicalSize::new(b.w, b.h))
        .map_err(|e| format!("플레이어를 열지 못했습니다: {e}"))?;
    with_map(&VIEWS, |m| m.insert(key.to_string(), label));
    Ok(wv)
}

/// 플레이어를 그 자리에 보인다. 없으면 만든다.
///
/// 웹뷰를 만드는 일은 메인 스레드에서 돌고 그 결과를 기다리므로 **async** 여야 한다(동기 커맨드는 메인 스레드에서 돈다).
/// 나머지 `player_*` 도 같은 이유로 async 다 — 웹뷰 조작이 메인 스레드를 기다리는 일이 없게.
#[tauri::command]
pub async fn player_show(app: AppHandle, id: String, url: String, bounds: Bounds, volume: Volume) -> Result<(), String> {
    let key = label_for(&id)?;
    if !bounds.valid() {
        return Err("플레이어 크기가 올바르지 않습니다".into());
    }
    with_map(&VOLUMES, |m| m.insert(key.clone(), volume));
    let wv = match find(&app, &key) {
        Some(wv) => {
            place(&wv, bounds)?;
            wv
        }
        None => create(&app, &key, start_url(&url), bounds)?,
    };
    wv.show().map_err(|e| e.to_string())?;
    record_rect(&app, &key, bounds);
    Ok(())
}

/// 자리만 옮긴다(위젯 크기 조절·창 크기 변경).
#[tauri::command]
pub async fn player_bounds(app: AppHandle, id: String, bounds: Bounds) -> Result<(), String> {
    let key = label_for(&id)?;
    if !bounds.valid() {
        return Err("플레이어 크기가 올바르지 않습니다".into());
    }
    let Some(wv) = find(&app, &key) else { return Ok(()) };
    place(&wv, bounds)?;
    record_rect(&app, &key, bounds);
    Ok(())
}

/// 잠시 숨긴다(편집 모드·다이얼로그). 페이지와 재생은 그대로다.
#[tauri::command]
pub async fn player_hide(app: AppHandle, id: String) -> Result<(), String> {
    let key = label_for(&id)?;
    forget_rect(&key);
    match find(&app, &key) {
        Some(wv) => wv.hide().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// 소리 크기를 바꾼다. 웹뷰가 아직 없으면 값만 기억했다가 페이지가 뜰 때 건다.
#[tauri::command]
pub async fn player_volume(app: AppHandle, id: String, volume: Volume) -> Result<(), String> {
    let key = label_for(&id)?;
    with_map(&VOLUMES, |m| m.insert(key.clone(), volume));
    match find(&app, &key) {
        Some(wv) => wv.eval(volume_script(volume)).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// 위젯을 지우거나 내릴 때. 재생도 멈춘다.
#[tauri::command]
pub async fn player_close(app: AppHandle, id: String) -> Result<(), String> {
    discard(&app, &label_for(&id)?)
}

/// 앱이 그리는 버튼: 뒤로·앞으로·새로고침·홈·기본 브라우저에서 열기.
#[tauri::command]
pub async fn player_nav(app: AppHandle, id: String, action: String) -> Result<(), String> {
    let key = label_for(&id)?;
    let wv = find(&app, &key).ok_or("플레이어가 열려 있지 않습니다")?;
    let r = match action.as_str() {
        "back" => wv.eval("history.back()"),
        "forward" => wv.eval("history.forward()"),
        "reload" => wv.reload(),
        "home" => wv.navigate(Url::parse(HOME).expect("상수")),
        "external" => {
            let u = wv.url().map_err(|e| e.to_string())?;
            open_external(&app, &u);
            Ok(())
        }
        other => return Err(format!("알 수 없는 동작입니다: {other}")),
    };
    r.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn allows_youtube_and_google_sign_in_over_https() {
        for ok in [
            "https://www.youtube.com/watch?v=abc",
            "https://m.youtube.com/",
            "https://music.youtube.com/",
            "https://youtu.be/abc",
            "https://accounts.google.com/v3/signin",
            "https://consent.youtube.com/m",
            "https://www.google.co.kr/sorry",
            "about:blank",
        ] {
            assert!(is_allowed(&u(ok)), "{ok}");
        }
    }

    #[test]
    fn rejects_other_hosts_lookalikes_and_schemes() {
        for bad in [
            "http://www.youtube.com/",          // https 만
            "https://evil.com/youtube.com",
            "https://youtube.com.evil.com/",
            "https://notyoutube.com/",
            "https://google.com.evil.net/",
            "file:///C:/Windows/win.ini",
            "javascript:alert(1)",
            "tauri://localhost/",
            "about:srcdoc",
        ] {
            assert!(!is_allowed(&u(bad)), "{bad}");
        }
    }

    #[test]
    fn start_url_falls_back_to_home() {
        assert_eq!(start_url("https://www.youtube.com/watch?v=x").as_str(), "https://www.youtube.com/watch?v=x");
        assert_eq!(start_url("https://evil.com/").as_str(), HOME);
        assert_eq!(start_url("not a url").as_str(), HOME);
        assert_eq!(start_url("").as_str(), HOME);
    }

    #[test]
    fn labels_only_take_safe_ids() {
        assert_eq!(label_for("a1-b_2").unwrap(), "ytp-a1-b_2");
        assert!(label_for("").is_err());
        assert!(label_for("../main").is_err());
        assert!(label_for(&"x".repeat(65)).is_err());
    }

    #[test]
    fn volume_script_puts_only_clamped_numbers_and_booleans() {
        // Arrange
        let loud = Volume { level: 250, muted: false };
        let quiet = Volume { level: 0, muted: true };
        // Act
        let a = volume_script(loud);
        let b = volume_script(quiet);
        // Assert: 100 을 넘는 값은 잘리고, 훅을 먼저 깐 뒤 값을 건다
        assert!(a.ends_with("window.__dbVol={v:100,m:false};window.__dbSet();"), "{a}");
        assert!(b.ends_with("window.__dbVol={v:0,m:true};window.__dbSet();"), "{b}");
        assert!(a.starts_with(VOLUME_HOOK));
    }

    #[test]
    fn bounds_must_be_finite_and_non_empty() {
        assert!(Bounds { x: 0.0, y: 0.0, w: 10.0, h: 10.0 }.valid());
        assert!(!Bounds { x: f64::NAN, y: 0.0, w: 10.0, h: 10.0 }.valid());
        assert!(!Bounds { x: 0.0, y: 0.0, w: 0.0, h: 10.0 }.valid());
    }

    #[test]
    fn point_over_player_uses_recorded_rects() {
        with_map(&RECTS, |r| r.insert("ytp-test".into(), (100, 100, 50, 40)));
        assert!(point_over_player(120, 120));
        assert!(!point_over_player(150, 120), "오른쪽 끝은 밖");
        forget_rect("ytp-test");
        assert!(!point_over_player(120, 120));
    }
}
