//! 창 관리: 작업영역 전체 캔버스, 모니터 목록, 트레이 메뉴, 히트 영역 기반 click-through.
//!
//! 창은 항상 완전 투명(카드만 CSS 로 그림)이고, 선택한 모니터의 작업영역(작업표시줄 제외)을 꽉 채운다.

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct MonitorInfo {
    pub name: String,
    pub primary: bool,
    pub bounds: Rect,
    /// 작업표시줄을 뺀 영역
    pub work: Rect,
}

// --- 모니터 열거 (Win32) ---------------------------------------------------------

#[cfg(target_os = "windows")]
pub fn monitors() -> Vec<MonitorInfo> {
    use windows_sys::Win32::Foundation::{LPARAM, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW,
    };

    const MONITORINFOF_PRIMARY: u32 = 1;
    unsafe extern "system" fn cb(h: HMONITOR, _dc: HDC, _r: *mut RECT, data: LPARAM) -> i32 {
        // SAFETY: data 는 아래에서 넘긴 Vec 포인터이며 열거 동안 유효하다.
        let out = unsafe { &mut *(data as *mut Vec<MonitorInfo>) };
        let mut info: MONITORINFOEXW = unsafe { std::mem::zeroed() };
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if unsafe { GetMonitorInfoW(h, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO) } != 0 {
            let name_len = info.szDevice.iter().position(|&c| c == 0).unwrap_or(info.szDevice.len());
            let name = String::from_utf16_lossy(&info.szDevice[..name_len]);
            let r = |r: RECT| Rect { x: r.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top };
            out.push(MonitorInfo {
                name,
                primary: info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0,
                bounds: r(info.monitorInfo.rcMonitor),
                work: r(info.monitorInfo.rcWork),
            });
        }
        1
    }

    let mut out: Vec<MonitorInfo> = Vec::new();
    // SAFETY: 콜백은 열거가 끝날 때까지만 out 을 참조한다.
    unsafe { EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), Some(cb), &mut out as *mut _ as LPARAM) };
    out
}

#[cfg(not(target_os = "windows"))]
pub fn monitors() -> Vec<MonitorInfo> {
    Vec::new()
}

fn pick_monitor(name: Option<&str>) -> Option<MonitorInfo> {
    let list = monitors();
    name.and_then(|n| list.iter().find(|m| m.name == n).cloned())
        .or_else(|| list.iter().find(|m| m.primary).cloned())
        .or_else(|| list.first().cloned())
}

/// 창의 현재 화면 좌표. 못 읽으면 None.
#[cfg(target_os = "windows")]
fn window_rect(app: &AppHandle) -> Option<Rect> {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowRect;
    let h = main_hwnd(app)?;
    let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    // SAFETY: h 는 살아 있는 메인 창의 핸들이고 r 은 유효한 RECT 다.
    if unsafe { GetWindowRect(h as _, &mut r) } == 0 {
        return None;
    }
    Some(Rect { x: r.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top })
}

#[cfg(not(target_os = "windows"))]
fn window_rect(_app: &AppHandle) -> Option<Rect> {
    None
}

/// 선택한 모니터의 작업영역으로 창을 맞춘다. 적용된 사각형을 돌려준다.
pub fn fit_to_work_area(app: &AppHandle, name: Option<&str>) -> Option<Rect> {
    let m = pick_monitor(name)?;
    let win = app.get_window("main")?;
    let _ = win.set_position(PhysicalPosition::new(m.work.x, m.work.y));
    let _ = win.set_size(PhysicalSize::new(m.work.w.max(1) as u32, m.work.h.max(1) as u32));
    Some(m.work)
}

#[tauri::command]
pub fn list_monitors() -> Vec<MonitorInfo> {
    monitors()
}

/// 캔버스로 쓰는 모니터. 설정에서 고른 모니터가 없으면 주 모니터.
pub fn canvas_monitor(app: &AppHandle) -> Option<MonitorInfo> {
    let name = app
        .try_state::<HitRegions>()
        .and_then(|s| s.0.lock().ok().and_then(|s| s.monitor.clone()));
    pick_monitor(name.as_deref())
}

#[tauri::command]
pub fn set_canvas_monitor(app: AppHandle, state: tauri::State<'_, HitRegions>, name: Option<String>) -> Option<Rect> {
    if let Ok(mut s) = state.0.lock() {
        s.monitor = name.clone();
        s.applied = None;
    }
    fit_to_work_area(&app, name.as_deref())
}

// --- 트레이 ----------------------------------------------------------------------

/// 트레이 메뉴. 상태를 가진 항목(잠금/테마)은 프론트로 이벤트만 보내고, 프론트가 진실 원천이다.
pub fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let toggle_lock = MenuItem::with_id(app, "toggle_lock", "편집 잠금/해제", true, None::<&str>)?;
    let toggle_theme = MenuItem::with_id(app, "toggle_theme", "반투명/단색 전환", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "설정...", true, None::<&str>)?;
    let show = MenuItem::with_id(app, "show", "표시/숨기기", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&toggle_lock, &toggle_theme, &settings, &PredefinedMenuItem::separator(app)?, &show, &quit],
    )?;

    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().expect("default icon"))
        .tooltip("deskboard")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            match id {
                "quit" => {
                    // 프론트가 디바운스 중인 설정을 먼저 저장할 시간을 준다 (저장 디바운스 150ms)
                    let _ = app.emit("ui://quit", ());
                    let app = app.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(400));
                        app.exit(0);
                    });
                }
                "show" => {
                    if let Some(w) = app.get_window("main") {
                        let visible = w.is_visible().unwrap_or(true);
                        let _ = if visible { w.hide() } else { w.show() };
                    }
                }
                other => {
                    let _ = app.emit(&format!("ui://{other}"), ());
                }
            }
        })
        .build(app)?;
    Ok(())
}

// --- 히트 영역 기반 click-through + 작업영역 유지 -------------------------------------
//
// 창은 투명하지만 빈 영역도 클릭을 가로채 바탕화면 아이콘을 누를 수 없다.
// 프론트가 위젯 사각형 목록을 보내면, 커서가 그 밖에 있을 때만 창을 커서 무시 상태로 바꾼다
// (커서 무시 중엔 웹뷰가 마우스 이벤트를 못 받으므로 OS 커서 좌표를 직접 폴링한다).

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct HitRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Default)]
pub struct HitState {
    rects: Vec<HitRect>,
    /// false 면 절대 무시하지 않는다 (편집 모드, 설정 패널 열림)
    enabled: bool,
    /// 캔버스로 쓸 모니터 이름 (None = 주 모니터)
    monitor: Option<String>,
    /// 마지막으로 적용한 작업영역
    applied: Option<Rect>,
}

pub struct HitRegions(pub Mutex<HitState>);

#[tauri::command]
pub fn set_hit_regions(app: AppHandle, state: tauri::State<'_, HitRegions>, rects: Vec<HitRect>, enabled: bool) {
    let was = match state.0.lock() {
        Ok(mut s) => {
            let was = s.enabled;
            s.rects = rects;
            s.enabled = enabled;
            was
        }
        Err(_) => return,
    };
    // 히트 영역이 켜져 있다 = 잠금 상태이고 설정 패널도 닫혀 있다. 이때만 z 상승을 막는다.
    #[cfg(target_os = "windows")]
    {
        HOLD_Z.store(enabled, Ordering::Relaxed);
        match z_on_hit_change(was, enabled) {
            ZOnHitChange::Raise => raise_for_modal(&app),
            ZOnHitChange::Lower => lower_to_desktop(&app),
            ZOnHitChange::Stay => {}
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (app, was);
}

/// 히트 영역이 켜지고 꺼질 때 z 를 어떻게 할지.
///
/// **왜 필요한가.** 잠금 상태에서는 위젯을 눌러도 창이 앱 위로 올라오지 않는다(`hold_z_proc`).
/// 그런데 톱니를 누르면 그 상태 그대로 설정 패널이 **화면 가운데**에 열린다 — 가운데를 앱 창이
/// 덮고 있으면 패널이 그 뒤에 숨어 "톱니가 안 눌린다" 가 된다. 트레이의 "설정..." 도 같다.
/// 그래서 패널·다이얼로그·편집 모드가 시작될 때(켜짐 → 꺼짐) 한 번 올리고,
/// 끝날 때(꺼짐 → 켜짐) 바탕화면 바로 위로 돌려놓는다.
///
/// 같은 값이 다시 와도(위젯을 옮길 때마다 불린다) 아무것도 하지 않는다 — 전이에서만 움직인다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
enum ZOnHitChange {
    Raise,
    Lower,
    Stay,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn z_on_hit_change(was_enabled: bool, enabled: bool) -> ZOnHitChange {
    match (was_enabled, enabled) {
        (true, false) => ZOnHitChange::Raise,
        (false, true) => ZOnHitChange::Lower,
        _ => ZOnHitChange::Stay,
    }
}

/// 설정 패널·다이얼로그가 보이도록 창을 일반 밴드 맨 위로 올리고 전경으로 삼는다.
///
/// 전경도 함께 가져온다 — 그래야 Esc 가 패널에 닿고, `enforce_z_order` 가 "사용자가 쓰는 중"
/// 으로 보고 다시 내리지 않는다. 트레이 메뉴에서 연 경우에도 우리 프로세스가 마지막 입력을
/// 받았으므로 `SetForegroundWindow` 가 허용된다.
#[cfg(target_os = "windows")]
fn raise_for_modal(app: &AppHandle) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, SetForegroundWindow, SetWindowPos, HWND_TOP, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE,
    };
    let Some(me) = main_hwnd(app) else { return };
    OWN_Z_MOVE.store(true, Ordering::Relaxed);
    // SAFETY: me 는 살아 있는 메인 창이다.
    unsafe {
        SetWindowPos(me as _, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        if GetForegroundWindow() as isize != me {
            SetForegroundWindow(me as _);
        }
    }
    OWN_Z_MOVE.store(false, Ordering::Relaxed);
}

/// 잠금으로 돌아왔다 — 바탕화면 바로 위로 내린다.
///
/// `enforce_z_order` 는 전경이 우리면 손대지 않으므로, 패널을 닫은 뒤 바탕화면에서 왔던
/// 사용자(돌려줄 창이 없다)에게는 투명 창이 앱들 위에 남는다. 그래서 여기서 직접 내린다.
#[cfg(target_os = "windows")]
fn lower_to_desktop(app: &AppHandle) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindow, SetWindowPos, GW_HWNDPREV, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    };
    let Some(me) = main_hwnd(app) else { return };
    let z = scan_z(me);
    if z.desktop == 0 {
        return; // 바탕화면을 못 찾는 셸 — 루프의 백오프에 맡긴다.
    }
    // SAFETY: z.desktop 은 방금 열거에서 얻은 살아 있는 창이다.
    let above_desktop = unsafe { GetWindow(z.desktop as _, GW_HWNDPREV) };
    if above_desktop as isize == me {
        return; // 이미 제자리
    }
    OWN_Z_MOVE.store(true, Ordering::Relaxed);
    // SAFETY: me 는 살아 있는 창이고, above_desktop 은 유효한 핸들이거나 null(HWND_TOP)이다.
    unsafe {
        SetWindowPos(me as _, above_desktop, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)
    };
    OWN_Z_MOVE.store(false, Ordering::Relaxed);
}

#[cfg(target_os = "windows")]
fn cursor_pos() -> Option<(i32, i32)> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut p = POINT { x: 0, y: 0 };
    // SAFETY: GetCursorPos 는 유효한 POINT 포인터만 요구한다.
    if unsafe { GetCursorPos(&mut p) } != 0 { Some((p.x, p.y)) } else { None }
}
#[cfg(not(target_os = "windows"))]
fn cursor_pos() -> Option<(i32, i32)> { None }

/// 마우스 왼쪽/오른쪽 버튼이 눌려 있거나 직전 폴링 이후 눌린 적이 있는지.
#[cfg(target_os = "windows")]
fn mouse_pressed() -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    // SAFETY: GetAsyncKeyState 는 인자 외 상태를 요구하지 않는다.
    let down = |vk: u16| unsafe { GetAsyncKeyState(vk as i32) } as u16 & 0x8001 != 0;
    down(VK_LBUTTON) || down(VK_RBUTTON)
}
#[cfg(not(target_os = "windows"))]
fn mouse_pressed() -> bool { false }

/// 커서가 **어떤 위젯 사각형에도 닿지 않는가** — 클릭을 바탕화면으로 통과시킬지 정하는 판정.
///
/// 화면 좌표를 창 기준 논리 좌표로 바꾼 뒤(DPI 배율을 나눈다) 사각형들과 견준다.
/// 경계 픽셀은 **안쪽으로** 친다 — 붙어 있는 두 위젯이 같은 경계를 모두 자기 것이라 주장하지만,
/// 결과가 "통과시키지 않는다" 로 같으므로 문제가 되지 않는다.
fn cursor_outside_all(
    rects: &[HitRect],
    cursor: (i32, i32),
    origin: (i32, i32),
    scale: f64,
) -> bool {
    if scale <= 0.0 {
        return false; // 배율을 못 믿겠으면 통과시키지 않는다 — 위젯이 안 눌리는 편이 낫다.
    }
    let lx = (cursor.0 - origin.0) as f64 / scale;
    let ly = (cursor.1 - origin.1) as f64 / scale;
    !rects
        .iter()
        .any(|r| lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h)
}

/// 클릭 통과를 켜고 끈다 — **tao 의 `set_ignore_cursor_events` 를 쓰지 않는다.**
///
/// tao 는 켜고 끌 때마다 `GWL_STYLE` 을 자기 플래그로 통째로 다시 쓰는데, 그 값에는 늘 `WS_CAPTION`·`WS_SYSMENU` 가
/// 들어가고 `SWP_FRAMECHANGED` 까지 보낸다. 커서가 위젯을 드나들 때마다 그러니 레이어드 창 위에 옛 모양 제목
/// 표시줄이 한순간 보이거나(rc.2), 설치 직후에는 창 전체에 테두리·제목 표시줄이 남았다(rc.3 스크린샷).
/// 그래서 확장 스타일의 두 비트(`WS_EX_TRANSPARENT | WS_EX_LAYERED`, tao 와 같은 최종 상태)만 직접 바꾸고,
/// 누가 제목 표시줄 스타일을 되살렸으면 걷어 낸다.
///
/// 캐시가 아니라 **실제 스타일과 비교**한다 — 다른 경로(tao 의 `show()` 등)가 스타일을 다시 써도 다음 틱에 맞춰진다.
#[cfg(target_os = "windows")]
fn set_click_through(win: &tauri::Window, ignore: bool, _cache: &mut bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, GWL_STYLE, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_CAPTION, WS_EX_LAYERED,
        WS_EX_TRANSPARENT, WS_THICKFRAME,
    };
    let Ok(h) = win.hwnd() else { return };
    let h = h.0 as windows_sys::Win32::Foundation::HWND;
    // SAFETY: h 는 살아 있는 메인 창이다. 스타일 읽기·쓰기는 어느 스레드에서도 된다.
    unsafe {
        let ex = GetWindowLongPtrW(h, GWL_EXSTYLE);
        let bits = (WS_EX_TRANSPARENT | WS_EX_LAYERED) as isize;
        let want = click_through_exstyle(ex, ignore, bits);
        if want != ex {
            SetWindowLongPtrW(h, GWL_EXSTYLE, want);
        }
        let style = GetWindowLongPtrW(h, GWL_STYLE);
        let frame = (WS_CAPTION | WS_THICKFRAME) as isize;
        if style & frame != 0 {
            SetWindowLongPtrW(h, GWL_STYLE, style & !frame);
            SetWindowPos(
                h,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn set_click_through(win: &tauri::Window, ignore: bool, cache: &mut bool) {
    if ignore != *cache && win.set_ignore_cursor_events(ignore).is_ok() {
        *cache = ignore;
    }
}

/// 원하는 확장 스타일: 클릭 통과면 `bits` 를 켜고, 아니면 끈다. 나머지 비트는 그대로.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn click_through_exstyle(ex: isize, ignore: bool, bits: isize) -> isize {
    if ignore { ex | bits } else { ex & !bits }
}

pub fn start_hit_test(app: AppHandle) {
    app.manage(HitRegions(Mutex::new(HitState::default())));
    if let Some(r) = fit_to_work_area(&app, None) {
        if let Ok(mut s) = app.state::<HitRegions>().0.lock() { s.applied = Some(r); }
    }
    std::thread::Builder::new()
        .name("hit-test".into())
        .spawn(move || {
            let mut ignoring = false;
            let mut was_pressed = false;
            let mut tick: u32 = 0;
            let mut last_slow: u64 = 0;
            loop {
                // 평소 50ms, 셸이 무언가 한 직후에는 16ms. 화면은 한 프레임(~16ms)마다 합성되므로
                // 그 주기면 잘못된 상태가 길어야 한두 프레임만 스친다.
                //
                // **8ms 까지 내리지 않는다** — 실측에서 그 속도로 z-order 를 되돌리면 셸의
                // "바탕화면 보기" 절차에 끼어들어 Win+D 가 가끔 통째로 씹혔다(8회 중 6~7회).
                // 깜빡임을 조금 더 줄이자고 기능을 떨어뜨릴 수는 없다.
                // 싼 검사(`invariant_broken`)로 거르기 때문에 이 주기로도 부담이 없다.
                std::thread::sleep(std::time::Duration::from_millis(if bursting() { 16 } else { 50 }));
                tick = tick.wrapping_add(1);
                // **`get_webview_window` 를 쓰지 않는다.** 플레이어 위젯이 자식 웹뷰를 붙이면 창에
                // 웹뷰가 둘이 되어 Tauri 가 그 창을 "웹뷰 창" 으로 보지 않고 None 을 준다 — 0.5.1-rc.1
                // 에서 이 루프가 통째로 건너뛰어져 클릭 통과·z-order·포커스 반환이 그 자리에 얼었다.
                let Some(win) = app.get_window("main") else { continue };

                // 칠 것이 없는 위젯을 눌러 얻은 전경이면 원래 창에 돌려준다.
                give_focus_back_if_idle(&app);

                // z-order 불변식. 매 틱 확인한다 — 검사가 싸고(`invariant_broken`),
                // 늦게 고칠수록 깜빡임이 길어지기 때문이다.
                enforce_z_order(&app);

                // 아래 두 가지는 드물게 확인해도 된다. 틱 주기가 가변이므로 시각으로 센다.
                let slow_due = now_ms().saturating_sub(last_slow) >= 2000;
                if slow_due {
                    last_slow = now_ms();
                    restore_if_minimized(&app);
                }

                // 2초마다: 창이 제자리에 있는지 확인한다.
                //
                // 모니터·작업표시줄이 바뀐 경우뿐 아니라 **창이 통째로 밀려난 경우**도 잡는다.
                // 예전에는 모니터 작업영역만 비교해서, 창이 화면 밖(-32000,-32000)으로
                // 치워지면 영영 돌아오지 않았다 — "바탕화면 보기" 가 그렇게 하기도 한다.
                if slow_due {
                    let monitor = match app.state::<HitRegions>().0.lock() {
                        Ok(s) => s.monitor.clone(),
                        Err(_) => continue,
                    };
                    if let Some(target) = pick_monitor(monitor.as_deref()).map(|m| m.work) {
                        if window_rect(&app) != Some(target) {
                            if let Some(r) = fit_to_work_area(&app, monitor.as_deref()) {
                                if let Ok(mut s) = app.state::<HitRegions>().0.lock() {
                                    s.applied = Some(r);
                                }
                            }
                        }
                    }
                }

                let (rects, enabled) = match app.state::<HitRegions>().0.lock() {
                    Ok(s) => (s.rects.clone(), s.enabled),
                    Err(_) => continue,
                };
                let want_ignore = enabled
                    && match (cursor_pos(), win.outer_position(), win.scale_factor()) {
                        (Some(cursor), Ok(pos), Ok(scale)) => {
                            cursor_outside_all(&rects, cursor, (pos.x, pos.y), scale)
                        }
                        _ => false,
                    };
                set_click_through(&win, want_ignore, &mut ignoring);

                // 히트 영역 밖(바탕화면·다른 앱) 클릭 알림 — 팝업 닫기용.
                // 창 blur 는 always-on-bottom 창에서 클릭 직후에도 발생해 쓸 수 없다.
                //
                // 위젯 사각형만으로는 부족하다: **다른 앱 창이 위젯을 덮은 자리**를 누르면
                // 사각형 안이라 알림이 안 나가 팝업이 열린 채 남았다. 커서 밑 창이 정말
                // 우리인지 함께 본다 (누르는 순간에만 묻는다 — 비용은 클릭당 한 번).
                let pressed = mouse_pressed();
                if pressed && !was_pressed && (want_ignore || !cursor_over_us(&app)) {
                    let _ = app.emit("hit://outside-press", ());
                }
                was_pressed = pressed;
            }
        })
        .expect("spawn hit-test thread");
}

// --- Win+D (바탕화면 보기) 에서 살아남기 -------------------------------------------
//
// **결론: 불변식 하나만 지킨다 — 대시보드는 바탕화면 바로 위, 나머지 앱 아래**
// (`enforce_z_order`). Win+D 가 Progman 을 끌어올리면 우리가 다시 그 위로 돌아간다.
// 창은 평범한 최상위 창으로 남으므로 DWM 알파 합성·포커스·IME 가 모두 정상이다.
//
// 아래는 실측으로 탈락한 것들이다 — 같은 길을 다시 가지 않으려고 남긴다.
//
// 1) **최소화 제외** — Win+D 는 `WS_MINIMIZEBOX` 가 있는 최상위 창만 최소화한다
//    (https://devblogs.microsoft.com/oldnewthing/20241021-00/?p=110393).
//    그런데 `tauri.conf.json` 의 `minimizable: false` 가 이미 그 스타일을 빼고 있었다.
//    즉 우리 창은 애초에 최소화되지 않았고, 이것만으로는 아무것도 달라지지 않았다.
//    (그래도 설정이 바뀌어도 깨지지 않게 `exclude_from_show_desktop` 으로 한 번 더 지운다.)
//
// 2) **topmost 로 올리기** — 이 창에서는 `SetWindowPos(HWND_TOPMOST)` 가 성공을 반환하면서도
//    `WS_EX_TOPMOST` 가 끝내 켜지지 않는다(앱 밖에서 불러도 같다). Tauri 의
//    `set_always_on_top` 은 먹지만 **비동기**라 한 틱 늦고, 그 사이 셸이 다시 덮는다.
//    그래서 `SetWindowPos(me, 바탕화면)` 만 쓴다 — 이 방향은 잘 먹는다.
//
// 3) **바탕화면의 자식으로 붙이기(`SetParent`)** — Win+D 는 풀렸지만 자식 창은 DWM 픽셀 단위
//    알파 합성을 받지 못한다. `WS_CLIPSIBLINGS` 사각형 클리핑으로 내려앉아 우리 창 사각형 안의
//    바탕화면 아이콘이 통째로 사라졌다. 투명함과 맞바꾸는 셈이라 버렸다.
//
// 4) **바탕화면을 소유자(owner)로 지정하기** (`GWLP_HWNDPARENT`) — 시스템이 소유된 창을 항상
//    소유자 위에 두므로 Win+D 는 확실히 해결됐다. 그러나 **활성화까지 끌고 온다**: Windows 는
//    소유자가 활성화되면 그 그룹의 마지막 활성 팝업(`GetLastActivePopup`)으로 활성화를 넘긴다.
//    그 결과 (a) 셸의 `ToggleDesktop` **방향 판정이 멈춰** Win+D 가 한 번 쓴 뒤 안 먹고
//    (`MinimizeAll`·`UndoMinimizeALL` 은 멀쩡한데 `ToggleDesktop` 만 붙잡힌다),
//    (b) 전경은 우리인데 포커스를 가진 컨트롤이 없어 **한/영 전환이 죽었다**.
//    `WS_EX_NOACTIVATE` 로도 막히지 않았고(그 비트는 *클릭* 활성화 정책이다), 전경을 돌려주면
//    이번엔 위젯 클릭으로 얻은 포커스까지 빼앗겼다. 대가가 너무 크다.
//
// 5) **`visible_apps == 0` 으로 "바탕화면 보기" 판정하기** — Show Desktop 이 끝내 최소화하지
//    못하는 창이 하나만 있어도(실측: 특정 Firefox 창) 이 조건은 영영 거짓이 된다.
//    지금 설계는 이 판정을 **아예 필요로 하지 않는다** — 불변식만 지키면 되기 때문이다.
//
// 타이밍 한 가지: 셸은 전경을 먼저 바꾸고 **그 다음에** Progman 을 올린다 (실측: 훅이 뜬 시점에
// `desktop_above` 는 아직 false 였다). 그래서 훅은 "이제부터 지켜보라"는 신호로만 쓰고,
// 실제 교정은 루프가 매 틱 한다.

#[cfg(target_os = "windows")]
fn main_hwnd(app: &AppHandle) -> Option<isize> {
    let win = app.get_window("main")?;
    // windows / windows-sys 의 HWND 버전 차이를 피하려고 raw 포인터로만 다룬다.
    win.hwnd().ok().map(|h| h.0 as isize)
}

/// 창을 Win+D 의 최소화 대상에서 제외한다. 시작 시 한 번 호출.
#[cfg(target_os = "windows")]
pub fn exclude_from_show_desktop(app: &AppHandle) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, GWL_STYLE, WS_MINIMIZEBOX,
    };
    let Some(h) = main_hwnd(app) else {
        log::warn!("HWND 를 얻지 못해 Win+D 제외를 건너뜀");
        return;
    };
    // SAFETY: h 는 살아 있는 메인 창의 핸들이다.
    unsafe {
        let style = GetWindowLongPtrW(h as _, GWL_STYLE);
        let next = style & !(WS_MINIMIZEBOX as isize);
        if next != style {
            SetWindowLongPtrW(h as _, GWL_STYLE, next);
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn exclude_from_show_desktop(_app: &AppHandle) {}

/// 안전망 — 어떤 이유로든 창이 최소화됐으면 포커스를 뺏지 않고 되살린다.
#[cfg(target_os = "windows")]
fn restore_if_minimized(app: &AppHandle) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{IsIconic, ShowWindow, SW_SHOWNOACTIVATE};
    let Some(h) = main_hwnd(app) else { return };
    // SAFETY: h 는 살아 있는 메인 창의 핸들이다.
    unsafe {
        if IsIconic(h as _) != 0 {
            ShowWindow(h as _, SW_SHOWNOACTIVATE);
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn restore_if_minimized(_app: &AppHandle) {}

/// z-order 한 번 훑기 결과.
#[cfg(target_os = "windows")]
#[derive(Default)]
struct ZScan {
    /// 바탕화면 창 (아이콘을 품은 Progman/WorkerW)
    desktop: isize,
    /// 바탕화면이 우리보다 위에 있다
    desktop_above: bool,
    /// 우리 아래에 있는 보통 창 수 (바탕화면 제외). 0 이어야 "맨 아래"다.
    others_below: u32,
}

/// 우리 창이 z-order 어디쯤 있는지 한 번에 잰다.
///
/// `EnumWindows` 는 위에 있는 창부터 준다. 보이지도 않고 크기도 없는 창은 세지 않는다 —
/// 그런 것까지 세면 "아래에 뭔가 있다"가 늘 참이 되어 계속 자리를 옮기게 된다.
#[cfg(target_os = "windows")]
fn scan_z(me: isize) -> ZScan {
    use windows_sys::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, FindWindowExW, GetClassNameW, GetWindowLongPtrW, GetWindowRect, IsIconic,
        IsWindowVisible, GWL_EXSTYLE, WS_EX_TOOLWINDOW,
    };

    struct S {
        me: isize,
        saw_me: bool,
        out: ZScan,
    }

    /// 창 클래스가 주어진 이름 중 하나인가. 창마다 불리므로 String 을 만들지 않는다.
    fn class_is(h: HWND, names: &[&str]) -> bool {
        let mut buf = [0u16; 32];
        // SAFETY: buf 는 요청한 길이만큼 유효하다.
        let n = unsafe { GetClassNameW(h, buf.as_mut_ptr(), buf.len() as i32) };
        if n <= 0 {
            return false;
        }
        let got = &buf[..n as usize];
        names.iter().any(|name| name.encode_utf16().eq(got.iter().copied()))
    }

    /// 바탕화면 아이콘(SHELLDLL_DefView)을 품은 창인가.
    fn holds_icons(h: HWND) -> bool {
        let cls: Vec<u16> = "SHELLDLL_DefView".encode_utf16().chain(std::iter::once(0)).collect();
        // SAFETY: h 는 열거로 얻은 유효한 핸들이다.
        !unsafe { FindWindowExW(h, std::ptr::null_mut(), cls.as_ptr(), std::ptr::null()) }.is_null()
    }

    fn has_area(h: HWND) -> bool {
        let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        // SAFETY: r 은 유효한 RECT 다.
        unsafe { GetWindowRect(h, &mut r) != 0 && r.right > r.left && r.bottom > r.top }
    }

    unsafe extern "system" fn visit(h: HWND, data: LPARAM) -> i32 {
        // SAFETY: data 는 아래에서 넘긴 S 포인터이며 열거 동안 유효하다.
        let s = unsafe { &mut *(data as *mut S) };
        if h as isize == s.me {
            s.saw_me = true;
            return 1;
        }
        if unsafe { IsWindowVisible(h) } == 0 || !has_area(h) {
            return 1;
        }
        if class_is(h, &["Progman", "WorkerW"]) && holds_icons(h) {
            if s.out.desktop == 0 {
                s.out.desktop = h as isize;
                s.out.desktop_above = !s.saw_me;
            }
            return 1;
        }
        // 지금 이 화면에 실제로 떠 있는 창만 센다.
        //  - 최소화: 화면에 없다
        //  - 도구 창(작업표시줄 팝업 등): 앱 창이 아니다
        //  - DWM cloaking: **다른 가상 데스크톱**의 창. `IsWindowVisible` 은 true 라서
        //    이걸 빼지 않으면 가상 데스크톱을 쓰는 순간 "바탕화면 보기" 판별이 망가진다
        //    (실측: Win+D 중인데도 9개로 세어졌다).
        // 우리 아래에 있는 **보통** 창만 센다. 최소화·도구 창·다른 가상 데스크톱의 창
        // (DWM cloaking)은 화면에 없으므로 우리가 비켜 줄 이유가 없다.
        if s.saw_me {
            let iconic = unsafe { IsIconic(h) } != 0;
            let tool =
                unsafe { GetWindowLongPtrW(h, GWL_EXSTYLE) } & (WS_EX_TOOLWINDOW as isize) != 0;
            if !iconic && !tool && cloaked(h as isize) == 0 {
                s.out.others_below = s.out.others_below.saturating_add(1);
            }
        }
        1
    }

    let mut s = S { me, saw_me: false, out: ZScan::default() };
    // SAFETY: 콜백은 열거가 끝날 때까지만 s 를 참조한다.
    unsafe { EnumWindows(Some(visit), &mut s as *mut _ as LPARAM) };
    s.out
}

/// 전체 z-order 를 훑어볼 필요가 있는지 싸게 판별한다.
///
/// 우리 자리가 틀어지는 경우는 둘뿐이다: "바탕화면 보기"로 바탕화면이 올라오거나,
/// 사용자가 위젯을 눌러 우리가 올라오거나. 둘 다 **전경 창이 바뀌는** 일이라
/// 전경 창만 보면 알 수 있다 (호출 두 번). 창을 전부 열거하는 건 그때만 한다.
/// 지금 z-order 가 불변식을 깨고 있는가 — 순수 판정이라 테스트할 수 있다.
///
/// 바탕화면을 못 찾았으면(`desktop == 0`) 손대지 않는다. 엉뚱한 창 뒤로 보내는 것보다
/// 가만히 두는 편이 안전하다.
#[cfg(target_os = "windows")]
fn needs_fix(z: &ZScan) -> bool {
    z.desktop != 0 && (z.desktop_above || z.others_below > 0)
}

/// 대시보드가 **키보드를 쓰는 중**인가 (프론트엔드가 알려 준다).
///
/// 입력 요소에 포커스가 있을 때만이 아니다 — 편집 모드·설정 패널·열린 팝업도 Esc 를 받아야
/// 하므로 참이다 (`App.tsx` 의 `keyboardWanted`). 이게 참인 동안에는 전경을 돌려주지 않는다.
///
/// **훅에서 거짓으로 되돌리지 않는다.** 프론트가 유일한 진실 원천이다 — 편집 모드에서 다른 앱을
/// 갔다 돌아왔을 때 훅이 지워 버리면, 프론트는 상태가 그대로라 다시 알리지 않고, 편집 중인데도
/// 전경을 빼앗긴다.
#[cfg(target_os = "windows")]
static KEYBOARD_WANTED: AtomicBool = AtomicBool::new(false);
/// 우리가 아니었던 마지막 전경 창 — 포커스를 돌려줄 곳.
#[cfg(target_os = "windows")]
static PREV_FOREGROUND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);
/// 우리 바로 전의 전경이 **바탕화면**이었다. 그때는 아무 데도 돌려주지 않는다 —
/// `PREV_FOREGROUND` 는 그보다 더 옛날 창이라, 돌려주면 사용자가 떠나온 앱이 엉뚱하게 튀어나온다.
#[cfg(target_os = "windows")]
static PREV_WAS_DESKTOP: AtomicBool = AtomicBool::new(false);
/// 이 시각이 지나면 포커스를 돌려줄지 판단한다. 0 이면 대기 중인 판단이 없다.
#[cfg(target_os = "windows")]
static DECIDE_AT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// 전경을 얻은 뒤 판단까지 기다리는 시간. 창이 먼저 활성화되고 웹뷰의 포커스 이벤트는
/// 몇 ms 뒤에 온다 — 즉시 판단하면 정당한 입력란 클릭까지 되돌려 버린다.
#[cfg(target_os = "windows")]
const FOCUS_SETTLE_MS: u64 = 250;
/// 버튼이 눌려 있으면(드래그 중) 이만큼 뒤에 다시 본다.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const FOCUS_RETRY_MS: u64 = 100;

/// 대시보드가 키보드를 쓰는 중인지 프론트엔드가 알려 준다.
///
/// **참 → 거짓으로 바뀌는 순간에도 판단을 예약한다.** 판단은 원래 전경이 *바뀔 때만* 예약됐는데,
/// 입력란에서 치다가 같은 창의 시계를 누르면 전경은 이미 우리라 훅이 다시 뜨지 않는다.
/// 그러면 입력 요소 없이 전경을 계속 쥐어 IME 가 "사용 안 함" 으로 남았다.
#[tauri::command]
pub fn ui_set_keyboard_wanted(app: AppHandle, active: bool) {
    #[cfg(target_os = "windows")]
    {
        let was = KEYBOARD_WANTED.swap(active, Ordering::Relaxed);
        if active {
            // 입력란을 눌렀다(또는 편집 모드에 들어갔다) — 돌려줄 이유가 없어졌다.
            DECIDE_AT.store(0, Ordering::Relaxed);
        } else if was && we_are_foreground(&app) {
            DECIDE_AT.store(now_ms() + FOCUS_SETTLE_MS, Ordering::Relaxed);
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (app, active);
}

// 아래 판정 묶음은 Windows 에서만 쓰지만, 테스트는 어느 플랫폼에서나 돌린다.

/// 포커스를 돌려줄지 정하는 데 필요한 것들 — OS 에서 읽어 온 값을 모아 순수 판정에 넘긴다.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
#[derive(Debug, Clone, Copy, Default)]
struct FocusSnapshot {
    /// 대시보드가 키보드를 쓰는 중이다 (입력란·편집 모드·설정 패널·팝업)
    keyboard_wanted: bool,
    /// 커서가 YouTube 플레이어(자식 웹뷰) 위다 — 그 안의 검색창에 칠 수 있다(`player.rs`).
    /// 메인 웹뷰는 자식 웹뷰의 포커스를 모르므로 `keyboard_wanted` 로는 알 수 없다.
    over_player: bool,
    /// 지금 전경이 우리다
    we_are_foreground: bool,
    /// 마우스 버튼이 눌려 있다 (드래그 중)
    button_down: bool,
    /// 우리 바로 전의 전경이 바탕화면이었다
    came_from_desktop: bool,
    /// 돌려줄 후보 창
    target: Option<FocusTarget>,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
#[derive(Debug, Clone, Copy)]
struct FocusTarget {
    hwnd: isize,
    /// 아직 살아 있고 보인다 (`IsWindow` && `IsWindowVisible`)
    alive: bool,
    /// 최소화돼 있다 — `IsWindowVisible` 은 최소화된 창에도 참이라 따로 본다
    minimized: bool,
    /// DWM cloaked — 다른 가상 데스크톱의 창
    cloaked: bool,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FocusDecision {
    /// 아무것도 하지 않는다
    Keep,
    /// 이만큼 뒤에 다시 본다
    RetryIn(u64),
    /// 이 창에 전경을 돌려준다
    GiveBack(isize),
}

/// 전경을 돌려줄지 정한다 — OS 호출이 없는 순수 판정이라 테스트할 수 있다.
///
/// 돌려주지 않는 경우가 돌려주는 경우보다 많다. **잘못 돌려주는 쪽이 더 나쁘기 때문이다** —
/// 가만히 두면 IME 표시가 잠깐 어긋날 뿐이지만, 엉뚱한 창을 깨우면 사용자가 보던 화면이 바뀐다.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn focus_decision(s: &FocusSnapshot) -> FocusDecision {
    if s.keyboard_wanted || s.over_player || !s.we_are_foreground {
        return FocusDecision::Keep; // 쓰는 중이거나(플레이어 포함), 이미 다른 창으로 옮겨 갔다.
    }
    // 드래그 도중에 전경을 넘기면 활성화가 바뀌며 마우스 캡처가 끊길 수 있다. 놓을 때까지 미룬다.
    if s.button_down {
        return FocusDecision::RetryIn(FOCUS_RETRY_MS);
    }
    // 바탕화면에 있던 사용자에게는 칠 대상 앱이 없다 — 옛 앱을 깨우지 않는다.
    if s.came_from_desktop {
        return FocusDecision::Keep;
    }
    match s.target {
        // 최소화된 창을 깨우면 Win+D 로 치워 둔 앱이 튀어나오고, cloaked 창이면 가상 데스크톱이 넘어간다.
        Some(t) if t.alive && !t.minimized && !t.cloaked => FocusDecision::GiveBack(t.hwnd),
        _ => FocusDecision::Keep,
    }
}

/// 시계·게이지처럼 **칠 것이 없는** 위젯을 눌러 얻은 전경이면 원래 창에 돌려준다.
///
/// **왜 필요한가.** 대시보드가 전경이 되면 Windows 는 IME 를 이쪽으로 옮기는데, 입력 요소가
/// 없으니 Chromium 이 "여기엔 입력이 없다" 고 알려 표시기가 "IME 를 사용하지 않습니다" 가 된다.
/// 그 상태로 남으면 한/영 키가 갈 곳을 잃는다 — 사용자가 겪은 증상이다.
///
/// **막지 않고 돌려주는 이유.** `WS_EX_NOACTIVATE` 로 활성화를 막아 봤더니 클릭이 DOM 포커스도
/// 잡지 못해 텍스트 입력이 통째로 죽었다 (실측: 입력란을 누르고 쳐도 글자가 안 들어갔다).
///
/// **왜 곧바로 판단하지 않는가.** 창이 먼저 활성화되고 웹뷰의 포커스 이벤트는 몇 ms 뒤에 온다.
/// 즉시 판단하면 정당한 입력란 클릭까지 되돌려 버린다. 그래서 잠깐 기다렸다가 다시 본다.
#[cfg(target_os = "windows")]
fn give_focus_back_if_idle(app: &AppHandle) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        IsIconic, IsWindow, IsWindowVisible, SetForegroundWindow,
    };
    let due = DECIDE_AT.load(Ordering::Relaxed);
    if due == 0 || now_ms() < due {
        return;
    }
    DECIDE_AT.store(0, Ordering::Relaxed);

    let prev = PREV_FOREGROUND.load(Ordering::Relaxed);
    // SAFETY: prev 는 훅에서 본 핸들이다. 그 사이 닫혔을 수 있어 살아 있는지부터 본다.
    let target = (prev != 0).then(|| unsafe {
        let alive = IsWindow(prev as _) != 0 && IsWindowVisible(prev as _) != 0;
        FocusTarget {
            hwnd: prev,
            alive,
            minimized: alive && IsIconic(prev as _) != 0,
            cloaked: alive && cloaked(prev) != 0,
        }
    });
    let snapshot = FocusSnapshot {
        keyboard_wanted: KEYBOARD_WANTED.load(Ordering::Relaxed),
        over_player: cursor_pos().map(|(x, y)| crate::player::point_over_player(x, y)).unwrap_or(false),
        we_are_foreground: we_are_foreground(app),
        button_down: mouse_held(),
        came_from_desktop: PREV_WAS_DESKTOP.load(Ordering::Relaxed),
        target,
    };
    match focus_decision(&snapshot) {
        FocusDecision::Keep => {}
        FocusDecision::RetryIn(ms) => DECIDE_AT.store(now_ms() + ms, Ordering::Relaxed),
        // SAFETY: 살아 있는 것을 방금 확인한 핸들이다. 지금 전경을 쥔 쪽이 우리이므로 이 호출은 허용된다.
        FocusDecision::GiveBack(h) => unsafe {
            SetForegroundWindow(h as _);
        },
    }
}

#[cfg(not(target_os = "windows"))]
fn give_focus_back_if_idle(_app: &AppHandle) {}

/// 지금 전경 창이 우리 메인 창인가.
#[cfg(target_os = "windows")]
fn we_are_foreground(app: &AppHandle) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    let Some(me) = main_hwnd(app) else { return false };
    // SAFETY: 인자 없는 조회.
    let fg = unsafe { GetForegroundWindow() };
    !fg.is_null() && fg as isize == me
}

/// 마우스 왼쪽/오른쪽 버튼이 **지금** 눌려 있는가.
///
/// `mouse_pressed` 와 달리 "직전 이후 눌린 적 있음"(`0x0001`) 비트는 보지 않는다 — 그 비트는
/// 읽으면 지워지므로, 같은 루프의 바깥 클릭 판정과 나눠 읽으면 서로 값을 빼앗는다.
#[cfg(target_os = "windows")]
fn mouse_held() -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    // SAFETY: GetAsyncKeyState 는 인자 외 상태를 요구하지 않는다.
    let down = |vk: u16| unsafe { GetAsyncKeyState(vk as i32) } as u16 & 0x8000 != 0;
    down(VK_LBUTTON) || down(VK_RBUTTON)
}

/// 이 창이 우리 프로세스의 것인가 (트레이 메뉴용 숨은 창, 파일 선택 대화상자 등).
#[cfg(target_os = "windows")]
fn is_our_process(h: windows_sys::Win32::Foundation::HWND) -> bool {
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;
    let mut pid: u32 = 0;
    // SAFETY: pid 는 유효한 출력 포인터다.
    unsafe { GetWindowThreadProcessId(h, &mut pid) };
    // SAFETY: 인자 없는 조회.
    pid != 0 && pid == unsafe { GetCurrentProcessId() }
}

/// 커서 바로 밑의 창이 우리 창(또는 그 자식)인가 — 바깥 클릭 판정에 쓴다.
///
/// 위젯 사각형만 보면 **다른 앱 창이 위젯을 덮고 있는 자리**도 안쪽으로 친다.
/// 그 앱을 눌러도 팝업이 닫히지 않던 이유다. 모르겠으면 "우리 위" 로 친다 —
/// 팝업이 엉뚱하게 닫히는 것보다 안 닫히는 편이 덜 나쁘다.
#[cfg(target_os = "windows")]
fn cursor_over_us(app: &AppHandle) -> bool {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOTOWNER};
    let (Some(me), Some((x, y))) = (main_hwnd(app), cursor_pos()) else { return true };
    // SAFETY: 값으로 넘기는 좌표와, 그 결과 핸들에 대한 조회다.
    unsafe {
        let h = WindowFromPoint(POINT { x, y });
        // `GA_ROOT` 만 보면 우리가 **소유한** 팝업(WebView2 의 드롭다운, 파일 선택 대화상자)이 바깥이 된다 —
        // 그 안을 눌렀는데 팝업이 닫힌다. 소유자 사슬의 뿌리가 우리이거나, 우리 프로세스의 창이면 안쪽이다.
        !h.is_null()
            && (GetAncestor(h, GA_ROOTOWNER) as isize == me || is_our_process(h))
    }
}
#[cfg(not(target_os = "windows"))]
fn cursor_over_us(_app: &AppHandle) -> bool {
    true
}

/// 우리 **바로 아래**에 있는 의미 있는 창 — z-order 불변식을 싸게 확인하는 수단.
///
/// `EnumWindows` 한 바퀴(창마다 클래스 이름 복사 + DWM 왕복)는 20Hz 로 돌리기엔 비싸다.
/// 아래로 한 칸씩 내려가며 **화면에 실제로 있는 첫 창**만 찾으면 되는데, 불변식이 지켜지는
/// 평소에는 우리와 바탕화면 사이에 보이지 않는 창 몇 개뿐이라 대개 몇 걸음이면 끝난다.
///
/// 위로 올라가며 묻지 않는 이유: 작업표시줄 같은 topmost 밴드가 **항상** 우리 위에 있어
/// "위에 뭐가 있나" 는 늘 참이라 쓸모가 없다. 아래로 내려가는 질문만 뜻이 있다.
///
/// 걸음 수에 상한을 둔다 — 열거 중에 목록이 바뀌면 원을 그릴 수 있다.
#[cfg(target_os = "windows")]
fn first_window_below(me: isize) -> Option<isize> {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindow, GetWindowLongPtrW, GetWindowRect, IsWindowVisible, GWL_EXSTYLE, GW_HWNDNEXT,
        WS_EX_TOOLWINDOW,
    };
    let mut h = me as windows_sys::Win32::Foundation::HWND;
    for _ in 0..64 {
        // SAFETY: h 는 살아 있는 창 핸들이다.
        h = unsafe { GetWindow(h, GW_HWNDNEXT) };
        if h.is_null() {
            return None;
        }
        // SAFETY: 위에서 얻은 유효한 핸들에 대한 조회다.
        unsafe {
            if IsWindowVisible(h) == 0 {
                continue;
            }
            let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            if GetWindowRect(h, &mut r) == 0 || r.right <= r.left || r.bottom <= r.top {
                continue;
            }
        }
        // **다른 가상 데스크톱의 창을 반드시 걸러야 한다.** 그런 창은 `IsWindowVisible` 이
        // 참이고 크기도 있어서, 빼먹으면 우리와 바탕화면 사이에 영원히 끼어 있는 것처럼 보인다.
        // 비용은 걱정 없다 — 열거 전체가 아니라 지나치는 몇 개에만 묻는다.
        if cloaked(h as isize) != 0 {
            continue;
        }
        // **바탕화면인지 먼저 본다.** Progman 은 `WS_EX_TOOLWINDOW` 를 달고 있어서(실측),
        // 도구 창을 먼저 걸러내면 정작 찾던 바탕화면을 건너뛰고 목록 끝까지 가 버린다.
        // 그러면 검사가 늘 "깨졌다" 고 답해 쉬지 않고 헛교정을 돌린다.
        if class_is_top(h, &["Progman", "WorkerW"]) {
            return Some(h as isize);
        }
        // SAFETY: 살아 있는 창 핸들에 대한 조회다.
        if unsafe { GetWindowLongPtrW(h, GWL_EXSTYLE) } & (WS_EX_TOOLWINDOW as isize) != 0 {
            continue;
        }
        return Some(h as isize);
    }
    None
}

/// 불변식이 깨졌는가 — 우리 바로 아래가 바탕화면이 아니면 깨진 것이다.
///
/// 아래에 아무것도 없다(`None`)면 우리가 맨 밑이라는 뜻이니 바탕화면보다 아래다 — 역시 깨진 것.
#[cfg(target_os = "windows")]
fn invariant_broken(me: isize) -> bool {
    match first_window_below(me) {
        Some(h) => !class_is_top(h as _, &["Progman", "WorkerW"]),
        None => true,
    }
}

/// 버스트가 끝나는 시각 (프로세스 시작 이후 ms). 이 시각 전까지는 루프가 빠르게 돈다.
#[cfg(target_os = "windows")]
static BURST_UNTIL: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// 고쳐도 소용없던 횟수 — 다른 바탕화면 위젯 앱과 무한히 싸우지 않으려고 센다.
#[cfg(target_os = "windows")]
static INEFFECTIVE: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
/// 바탕화면 창 자체를 못 찾았을 때 다시 훑어볼 시각. 그 전까지는 열거를 건너뛴다.
#[cfg(target_os = "windows")]
static NO_DESKTOP_UNTIL: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// 바탕화면을 못 찾았을 때 쉬는 시간. 셸이 다시 뜨는 동안(explorer 재시작 등)을 덮는다.
#[cfg(target_os = "windows")]
const NO_DESKTOP_BACKOFF_MS: u64 = 2000;

#[cfg(target_os = "windows")]
fn now_ms() -> u64 {
    // **64비트 쪽을 쓴다.** `GetTickCount` 는 49.7일에 한 바퀴 돌아 0 으로 떨어지는데,
    // 이 앱은 재부팅 없이 몇 주씩 떠 있는 것이 정상이라 그때 버스트·포커스 반환 판정이
    // 한 번 어긋난다 (미래 시각과 비교하게 된다).
    use windows_sys::Win32::System::SystemInformation::GetTickCount64;
    // SAFETY: 인자 없는 조회.
    unsafe { GetTickCount64() }
}

/// 셸이 무언가 했다 — 잠시 빠르게 지켜본다.
///
/// Win+D 는 창을 하나씩 최소화하므로 매 단계가 이걸 다시 부른다. 그래서 버스트 길이를 숫자로
/// 정해 둘 필요가 없다 — 창이 많은 기계에서는 저절로 길어진다.
#[cfg(target_os = "windows")]
fn arm_burst() {
    // 연달아 고쳐도 소용이 없으면(다른 위젯 앱이 같은 자리를 노리는 경우 등) 버스트를 켜지
    // 않는다. 안 그러면 125Hz 로 서로 밀어내며 CPU 만 태운다.
    if INEFFECTIVE.load(Ordering::Relaxed) >= 2 {
        return;
    }
    BURST_UNTIL.store(now_ms() + 1000, Ordering::Relaxed);
}

#[cfg(target_os = "windows")]
fn bursting() -> bool {
    now_ms() < BURST_UNTIL.load(Ordering::Relaxed)
}

#[cfg(not(target_os = "windows"))]
fn bursting() -> bool {
    false
}

/// **불변식: 대시보드는 바탕화면 바로 위, 나머지 앱 아래.**
///
/// z-order 를 다루는 곳은 여기 하나뿐이다. 바탕화면이 우리 위로 올라왔거나 우리 아래에 보통
/// 창이 있으면 바탕화면 바로 위로 되돌린다.
///
/// **`SetWindowPos` 의 두 번째 인자를 조심할 것.** `hWndInsertAfter` 는 "positioned window
/// **앞에 올** 창"이다 — 즉 우리는 그 창 **바로 아래**로 간다. 그래서 `SetWindowPos(me, 바탕화면)`
/// 은 우리를 바탕화면 **밑에** 묻는다. 이 세션 내내 그 호출을 "바탕화면 바로 위로 올린다"고
/// 적어 두고 썼는데, 올리는 쪽이 한 번도 작동하지 않은 진짜 이유가 이것이었다.
/// 바로 위로 가려면 **지금 바탕화면 위에 있는 창**을 대상으로 줘야 한다.
///
/// `SetWindowPos(HWND_TOPMOST)` 는 쓰지 않는다 — 이 창에서는 TRUE 를 반환하면서
/// `WS_EX_TOPMOST` 가 끝내 켜지지 않았다. Tauri 의 `set_always_on_top` 은 먹지만 **비동기**다.
///
/// **전경이 우리일 때는 내리지 않는다** — 사용자가 위젯을 클릭해 얻은 포커스와 싸우지 않기
/// 위해서다. 그동안 잠깐 앱 위로 올라올 수 있는데, 그건 허용하기로 했다.
#[cfg(target_os = "windows")]
fn enforce_z_order(app: &AppHandle) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindow, SetWindowPos, GW_HWNDPREV, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE,
    };
    let Some(me) = main_hwnd(app) else { return };
    // SAFETY: 인자 없는 조회.
    let fg = unsafe { GetForegroundWindow() };
    if !fg.is_null() && fg as isize == me {
        return; // 사용자가 쓰는 중이다.
    }
    // 싼 검사로 먼저 거른다 — 평소에는 여기서 끝나고 `EnumWindows` 는 돌지 않는다.
    if !invariant_broken(me) {
        INEFFECTIVE.store(0, Ordering::Relaxed);
        return;
    }
    // **바탕화면 창을 못 찾는 셸에서는 잠시 쉰다.** ExplorerPatcher 같은 대체 셸이나
    // explorer 가 죽어 있는 동안에는 `first_window_below` 가 늘 "깨졌다" 고 답하는데,
    // 그대로 두면 아래 `EnumWindows` 가 매 틱(50ms) 돈다. 어차피 바탕화면이 없으면
    // `needs_fix` 가 거짓이라 할 일도 없다 — 확인 주기만 늦춘다.
    if now_ms() < NO_DESKTOP_UNTIL.load(Ordering::Relaxed) {
        return;
    }
    // 깨졌을 때만 제대로 훑어 바탕화면 창을 찾는다.
    let z = scan_z(me);
    if z.desktop == 0 {
        NO_DESKTOP_UNTIL.store(now_ms() + NO_DESKTOP_BACKOFF_MS, Ordering::Relaxed);
        return;
    }
    NO_DESKTOP_UNTIL.store(0, Ordering::Relaxed);
    if !needs_fix(&z) {
        return;
    }
    // 바탕화면 **바로 위**에 있는 창을 삽입 대상으로 삼는다. 바탕화면이 맨 위라 그런 창이
    // 없으면 null = HWND_TOP 이 되어 일반 밴드의 맨 위로 간다 — 역시 바탕화면 위다.
    // SAFETY: z.desktop 은 방금 열거에서 얻은 살아 있는 창이다.
    let above_desktop = unsafe { GetWindow(z.desktop as _, GW_HWNDPREV) };
    // 우리가 옮기는 것이니 `hold_z_proc` 가 막지 않게 표시한다. 다른 스레드의 창에 대한
    // `SetWindowPos` 는 `WM_WINDOWPOSCHANGING` 을 동기로 보내므로 호출 동안만 켜 두면 된다.
    OWN_Z_MOVE.store(true, Ordering::Relaxed);
    // SAFETY: me 는 살아 있는 창이고, above_desktop 은 유효한 핸들이거나 null(HWND_TOP)이다.
    unsafe {
        SetWindowPos(me as _, above_desktop, 0, 0, 0, 0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)
    };
    OWN_Z_MOVE.store(false, Ordering::Relaxed);
    // 고쳤는데도 그대로면 누군가 같은 자리를 다투고 있다. 두 번 연속이면 버스트를 접는다.
    if invariant_broken(me) {
        INEFFECTIVE.fetch_add(1, Ordering::Relaxed);
    } else {
        INEFFECTIVE.store(0, Ordering::Relaxed);
    }
}

#[cfg(not(target_os = "windows"))]
fn enforce_z_order(_app: &AppHandle) {}



/// 창 클래스 비교 (열거 콜백 밖에서도 쓰려고 따로 둔다).
#[cfg(target_os = "windows")]
fn class_is_top(h: windows_sys::Win32::Foundation::HWND, names: &[&str]) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::GetClassNameW;
    let mut buf = [0u16; 32];
    // SAFETY: buf 는 요청한 길이만큼 유효하다.
    let n = unsafe { GetClassNameW(h, buf.as_mut_ptr(), buf.len() as i32) };
    if n <= 0 {
        return false;
    }
    let got = &buf[..n as usize];
    names.iter().any(|name| name.encode_utf16().eq(got.iter().copied()))
}


/// 창이 DWM 으로 가려졌는지. 0 = 보임, 그 외 = 가려짐.
///
/// **다른 가상 데스크톱의 창이 여기서 걸러진다.** 이걸 빼면 "떠 있는 앱 창" 수가 항상 0 이 아니라
/// 실제로는 아무것도 안 보이는데도 "바탕화면 보기가 아니다" 로 판정된다.
#[cfg(target_os = "windows")]
fn cloaked(h: isize) -> u32 {
    use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    let mut v: u32 = 0;
    // SAFETY: v 는 크기를 함께 넘기는 유효한 출력 버퍼다.
    unsafe {
        DwmGetWindowAttribute(
            h as _,
            DWMWA_CLOAKED as u32,
            &mut v as *mut u32 as *mut _,
            std::mem::size_of::<u32>() as u32,
        );
    }
    v
}


// --- 클릭해도 앱 위로 올라오지 않기 -------------------------------------------------
//
// 창을 클릭하면 Windows 는 활성화와 함께 그 창을 z 맨 위로 올린다. 그래서 위젯을 누르는 순간
// 대시보드가 겹친 앱들 위로 튀어 올랐다가, 포커스 반환(250ms)과 불변식 교정이 다시 내릴 때까지
// 깜빡였다. `enforce_z_order` 는 전경이 우리인 동안 손대지 않으므로 그 사이를 막을 수 없다.
//
// 올리는 일은 결국 우리 창에 `WM_WINDOWPOSCHANGING` 으로 온다. 거기서 `SWP_NOZORDER` 를 붙이면
// **활성화·포커스·IME 는 그대로 일어나고 올라가는 것만 빠진다** — 탈락한 시도들
// (`WS_EX_NOACTIVATE`, 소유자 지정)이 깨뜨린 것이 바로 그 활성화 경로였다.
//
// 막는 것은 잠금 상태(히트 영역 켜짐)일 때뿐이다. 편집 모드·설정 패널·다이얼로그는 이미 활성화된
// 뒤에 열리므로 클릭이 올려 주지 않는다 — 열리는 순간 `set_hit_regions` 가 직접 올린다(`raise_for_modal`).
// 우리가 직접 옮기는 호출(`enforce_z_order`)은 `OWN_Z_MOVE` 로 표시해 통과시킨다.

/// 잠금 상태라 활성화에 딸려 오는 z 상승을 막는다 (`set_hit_regions` 의 `enabled`).
#[cfg(target_os = "windows")]
static HOLD_Z: AtomicBool = AtomicBool::new(false);
/// 지금 z 를 옮기는 것은 우리다 (`enforce_z_order`) — 막지 않는다.
#[cfg(target_os = "windows")]
static OWN_Z_MOVE: AtomicBool = AtomicBool::new(false);
/// 다른 서브클래스(tao)와 겹치지 않을 아무 id. 같은 (proc, id) 로 다시 부르면 덮어쓸 뿐이다.
#[cfg(target_os = "windows")]
const SUBCLASS_ID: usize = 0x64_6b_62; // "dkb"

#[cfg(target_os = "windows")]
unsafe extern "system" fn hold_z_proc(
    hwnd: windows_sys::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows_sys::Win32::Foundation::WPARAM,
    lparam: windows_sys::Win32::Foundation::LPARAM,
    _id: usize,
    _data: usize,
) -> windows_sys::Win32::Foundation::LRESULT {
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SWP_NOZORDER, WINDOWPOS, WM_NCACTIVATE, WM_NCDESTROY, WM_WINDOWPOSCHANGING,
    };
    if msg == WM_NCACTIVATE {
        // 활성화가 바뀔 때 기본 처리가 제목 표시줄을 다시 그리지 않게 한다(레이어드 창은 DWM 프레임이 없어
        // user32 가 옛 모양 제목 표시줄을 직접 그린다). 근본 대책은 `set_click_through` 다.
        // lParam = -1: 활성 상태는 바꾸되 비클라이언트 영역은 다시 그리지 않는다 (WM_NCACTIVATE 문서).
        // SAFETY: 서브클래스 프로시저 안에서 다음 프로시저로 넘기는 정해진 호출이다.
        return unsafe { DefSubclassProc(hwnd, msg, wparam, -1) };
    }
    if msg == WM_WINDOWPOSCHANGING
        && lparam != 0
        && HOLD_Z.load(Ordering::Relaxed)
        && !OWN_Z_MOVE.load(Ordering::Relaxed)
    {
        // SAFETY: WM_WINDOWPOSCHANGING 의 lParam 은 고쳐 써도 되는 WINDOWPOS 포인터다.
        let wp = unsafe { &mut *(lparam as *mut WINDOWPOS) };
        wp.flags |= SWP_NOZORDER;
    }
    if msg == WM_NCDESTROY {
        // 창이 사라지는 마지막 메시지 — 여기서 떼야 한다 (SetWindowSubclass 의 규약).
        // SAFETY: 이 프로시저를 건 바로 그 (proc, id) 를 떼는 호출이다.
        unsafe { RemoveWindowSubclass(hwnd, Some(hold_z_proc), SUBCLASS_ID) };
    }
    // SAFETY: 서브클래스 프로시저 안에서 다음 프로시저로 넘기는 정해진 호출이다.
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
}

/// 시작 시 한 번. 창을 만든 스레드에서 불러야 한다 (`SetWindowSubclass` 의 제약, `lib.rs` 의 setup).
#[cfg(target_os = "windows")]
pub fn hold_z_on_activate(app: &AppHandle) {
    use windows_sys::Win32::UI::Shell::SetWindowSubclass;
    let Some(me) = main_hwnd(app) else { return };
    // SAFETY: me 는 살아 있는 메인 창이고, 프로시저는 정적 함수라 창보다 오래 산다.
    if unsafe { SetWindowSubclass(me as _, Some(hold_z_proc), SUBCLASS_ID, 0) } == 0 {
        log::warn!("z 상승 차단 서브클래스를 걸지 못했습니다 — 클릭 시 잠깐 앱 위로 올라올 수 있습니다");
    }
}

#[cfg(not(target_os = "windows"))]
pub fn hold_z_on_activate(_app: &AppHandle) {}

/// 메인 창 핸들 — 훅 콜백은 `AppHandle` 을 받을 수 없어 여기서 읽는다.
#[cfg(target_os = "windows")]
static ME_HWND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

/// 전경 창이 바뀌는 **순간**을 잡는 훅.
///
/// 폴링으로는 늦다 — 실측에서 우리가 200ms 남짓 전경을 쥐는 사이 셸이 그것을 읽어 토글 방향
/// 판정이 멈췄다(6회 중 2회만 반전). `EVENT_SYSTEM_FOREGROUND` 는 ms 단위로 온다.
///
/// 이 훅은 **타이핑을 방해하지 않는다** — 전경이 *바뀔 때만* 불리는데, 글자를 치는 동안에는
/// 전경이 바뀌지 않기 때문이다.
#[cfg(target_os = "windows")]
unsafe extern "system" fn on_shell_event(
    _hook: windows_sys::Win32::UI::Accessibility::HWINEVENTHOOK,
    event: u32,
    hwnd: windows_sys::Win32::Foundation::HWND,
    id_object: i32,
    _id_child: i32,
    _thread: u32,
    _time: u32,
) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZESTART,
    };
    // OBJID_WINDOW(0) 만 본다 — 자식 컨트롤 이벤트는 우리 관심사가 아니다.
    if id_object != 0 {
        return;
    }
    // 창이 최소화되기 시작했다 = Win+D 의 한 단계다. 단계마다 버스트가 갱신되므로
    // 창이 몇 개든 그 행렬이 끝날 때까지 빠른 감시가 이어진다.
    if event == EVENT_SYSTEM_MINIMIZESTART {
        arm_burst();
        return;
    }
    if event != EVENT_SYSTEM_FOREGROUND {
        return;
    }
    let me = ME_HWND.load(Ordering::Relaxed);
    if me != 0 && hwnd as isize == me {
        // 우리가 전경이 됐다. 입력란을 눌러서인지 아닌지는 아직 모른다 — 웹뷰의 포커스
        // 이벤트가 몇 ms 뒤에 오기 때문이다. 잠깐 뒤에 다시 보기로 표시만 해 둔다.
        // (`KEYBOARD_WANTED` 는 건드리지 않는다 — 프론트가 진실 원천이다.)
        DECIDE_AT.store(now_ms() + FOCUS_SETTLE_MS, Ordering::Relaxed);
        return;
    }
    if hwnd.is_null() {
        return;
    }
    // 바탕화면이 전경이 됐다. 돌려줄 곳으로 삼지는 않는다(거기로 돌려주면 IME 가 다시 갈 곳을
    // 잃는다). 대신 "바탕화면에서 왔다" 를 기억해, 그 사이 위젯을 누르면 아무 데도 돌려주지 않는다.
    //
    // **셸은 전경을 먼저 바꾸고 그 다음에 Progman 을 올린다** (실측: 이 시점에
    // `desktop_above` 는 아직 false 였다). 그래서 여기서 고치지 않고 버스트만 켠다 —
    // 실제 교정은 뒤따라 오는 변화를 보고 루프가 한다.
    if class_is_top(hwnd, &["Progman", "WorkerW"]) {
        PREV_WAS_DESKTOP.store(true, Ordering::Relaxed);
        arm_burst();
        return;
    }
    // 작업표시줄과 우리 프로세스의 다른 창(트레이 메뉴용 숨은 창·파일 선택 대화상자)은
    // 돌려줄 곳이 아니다 — 숨은 창이 기억되면 반환이 조용히 취소되어 IME 가 그대로 남았다.
    // 기억을 덮어쓰지도 않는다: 그 전의 앱이 여전히 맞는 대상이다.
    if class_is_top(hwnd, &["Shell_TrayWnd"]) || is_our_process(hwnd) {
        return;
    }
    // 우리가 아닌 앱 창이 전경이 됐다 — 나중에 포커스를 돌려줄 곳으로 기억한다.
    PREV_FOREGROUND.store(hwnd as isize, Ordering::Relaxed);
    PREV_WAS_DESKTOP.store(false, Ordering::Relaxed);
}

/// 시작 시 한 번. 메시지 루프가 있는 스레드에서 불러야 한다 (`lib.rs` 의 setup).
#[cfg(target_os = "windows")]
pub fn watch_foreground(app: &AppHandle) {
    use windows_sys::Win32::UI::Accessibility::SetWinEventHook;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZESTART, WINEVENT_OUTOFCONTEXT,
    };
    if let Some(me) = main_hwnd(app) {
        ME_HWND.store(me, Ordering::Relaxed);
    }
    // FOREGROUND..MINIMIZESTART 를 한 훅으로 받고 콜백에서 가른다. **우리 프로세스의
    // 이벤트도 받아야 한다** — 위젯을 눌러 우리가 전경이 되는 순간을 여기서 알아야
    // 포커스를 돌려줄지 판단할 수 있다.
    // SAFETY: 콜백은 정적 함수이고, 훅은 프로세스가 끝날 때까지 산다.
    let h = unsafe {
        SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_MINIMIZESTART,
            std::ptr::null_mut(),
            Some(on_shell_event),
            0,
            0,
            WINEVENT_OUTOFCONTEXT,
        )
    };
    if h.is_null() {
        log::warn!("셸 이벤트 훅을 걸지 못했습니다 — 50ms 주기 검사만 동작합니다");
    }
}

#[cfg(not(target_os = "windows"))]
pub fn watch_foreground(_app: &AppHandle) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn click_through_only_flips_its_own_bits() {
        // Arrange: TRANSPARENT(0x20) | LAYERED(0x80000), 그 밖에 APPWINDOW(0x40000)·NOPARENTNOTIFY(0x10)
        let bits = 0x20 | 0x8_0000;
        let others = 0x4_0000 | 0x10;
        // Act / Assert
        assert_eq!(click_through_exstyle(others, true, bits), others | bits);
        assert_eq!(click_through_exstyle(others | bits, false, bits), others);
        assert_eq!(click_through_exstyle(others | bits, true, bits), others | bits);
        assert_eq!(click_through_exstyle(others, false, bits), others);
    }

    #[test]
    fn main_window_is_never_looked_up_as_a_webview_window() {
        // Arrange: 플레이어의 자식 웹뷰가 붙으면 웹뷰 창 조회는 None 이 된다
        let banned = concat!("get_webview", "_window(");
        let sources = [
            ("window.rs", include_str!("window.rs")),
            ("lib.rs", include_str!("lib.rs")),
            ("player.rs", include_str!("player.rs")),
        ];
        // Act
        let offenders: Vec<&str> = sources.iter().filter(|(_, s)| s.contains(banned)).map(|(n, _)| *n).collect();
        // Assert
        assert!(offenders.is_empty(), "메인 창은 get_window 로 찾아야 한다: {offenders:?}");
    }

    #[test]
    fn opening_a_panel_while_locked_raises_the_window() {
        // Arrange: 잠금(히트 영역 켜짐) 상태에서 톱니를 눌러 설정 패널이 열린다
        let (was, now) = (true, false);
        // Act
        let action = z_on_hit_change(was, now);
        // Assert: 앱 창 뒤에 숨지 않도록 올린다 (0.4.4 "톱니가 안 눌린다" 회귀)
        assert_eq!(action, ZOnHitChange::Raise);
    }

    #[test]
    fn closing_the_panel_lowers_back_to_the_desktop() {
        let action = z_on_hit_change(false, true);
        assert_eq!(action, ZOnHitChange::Lower);
    }

    #[test]
    fn repeated_updates_with_the_same_state_do_not_move_the_window() {
        // 위젯을 옮길 때마다 같은 값으로 다시 불린다 — 그때마다 올리면 편집 중 깜빡인다
        assert_eq!(z_on_hit_change(true, true), ZOnHitChange::Stay);
        assert_eq!(z_on_hit_change(false, false), ZOnHitChange::Stay);
    }

    fn rect(x: f64, y: f64, w: f64, h: f64) -> HitRect {
        HitRect { x, y, w, h }
    }

    #[test]
    fn a_cursor_on_a_widget_does_not_pass_through() {
        let rects = [rect(100.0, 100.0, 200.0, 80.0)];
        assert!(!cursor_outside_all(&rects, (150, 120), (0, 0), 1.0));
    }

    #[test]
    fn a_cursor_on_empty_canvas_passes_through() {
        let rects = [rect(100.0, 100.0, 200.0, 80.0)];
        assert!(cursor_outside_all(&rects, (50, 50), (0, 0), 1.0));
    }

    #[test]
    fn the_window_origin_is_subtracted_before_comparing() {
        let rects = [rect(0.0, 0.0, 10.0, 10.0)];
        // 창이 (1000, 500) 에 있으면 화면 좌표 (1005, 505) 가 위젯 안이다.
        assert!(!cursor_outside_all(&rects, (1005, 505), (1000, 500), 1.0));
        // 원점을 빼지 않았다면 (5, 5) 로 읽혀 엉뚱하게 맞았을 것이다.
        assert!(cursor_outside_all(&rects, (5, 5), (1000, 500), 1.0));
    }

    #[test]
    fn the_dpi_scale_is_divided_out() {
        let rects = [rect(0.0, 0.0, 100.0, 100.0)];
        // 150% 배율에서 논리 100 은 물리 150 이다. 물리 140 은 아직 안쪽.
        assert!(!cursor_outside_all(&rects, (140, 140), (0, 0), 1.5));
        assert!(cursor_outside_all(&rects, (160, 160), (0, 0), 1.5));
    }

    #[test]
    fn a_boundary_pixel_counts_as_inside() {
        let rects = [rect(10.0, 10.0, 10.0, 10.0)];
        assert!(!cursor_outside_all(&rects, (10, 10), (0, 0), 1.0));
        assert!(!cursor_outside_all(&rects, (20, 20), (0, 0), 1.0));
        assert!(cursor_outside_all(&rects, (21, 20), (0, 0), 1.0));
    }

    #[test]
    fn with_no_widgets_everything_passes_through() {
        assert!(cursor_outside_all(&[], (0, 0), (0, 0), 1.0));
    }

    #[test]
    fn a_nonsense_scale_never_passes_clicks_through() {
        // 배율을 못 읽으면 위젯이 안 눌리는 쪽이 낫다 — 바탕화면으로 새는 것보다.
        assert!(!cursor_outside_all(&[], (0, 0), (0, 0), 0.0));
    }

    #[test]
    fn any_of_several_widgets_blocks_the_click() {
        let rects = [rect(0.0, 0.0, 10.0, 10.0), rect(100.0, 100.0, 10.0, 10.0)];
        assert!(!cursor_outside_all(&rects, (105, 105), (0, 0), 1.0));
        assert!(cursor_outside_all(&rects, (50, 50), (0, 0), 1.0));
    }

    // --- 포커스 반환 판정 ---

    const APP: isize = 0x20a0c;

    fn app_window() -> FocusTarget {
        FocusTarget { hwnd: APP, alive: true, minimized: false, cloaked: false }
    }

    /// 시계를 눌러 막 전경을 얻은 평범한 상황 — 돌려줘야 하는 기본 경우.
    fn clicked_a_clock() -> FocusSnapshot {
        FocusSnapshot { we_are_foreground: true, target: Some(app_window()), ..Default::default() }
    }

    #[test]
    fn clicking_a_widget_with_nothing_to_type_gives_focus_back() {
        assert_eq!(focus_decision(&clicked_a_clock()), FocusDecision::GiveBack(APP));
    }

    #[test]
    fn while_the_dashboard_wants_the_keyboard_focus_stays() {
        // 입력란·편집 모드(Esc)·설정 패널·열린 팝업 — 전부 프론트가 하나로 접어 알린다.
        let s = FocusSnapshot { keyboard_wanted: true, ..clicked_a_clock() };
        assert_eq!(focus_decision(&s), FocusDecision::Keep);
        // 플레이어(자식 웹뷰) 위를 눌렀다 — 유튜브 검색창에 칠 수 있다
        let s = FocusSnapshot { over_player: true, ..clicked_a_clock() };
        assert_eq!(focus_decision(&s), FocusDecision::Keep);
    }

    #[test]
    fn once_another_window_is_foreground_there_is_nothing_to_give_back() {
        let s = FocusSnapshot { we_are_foreground: false, ..clicked_a_clock() };
        assert_eq!(focus_decision(&s), FocusDecision::Keep);
    }

    #[test]
    fn a_drag_in_progress_postpones_the_decision() {
        // 드래그 도중 활성화가 바뀌면 마우스 캡처가 끊길 수 있다. 놓을 때까지 미룬다.
        let s = FocusSnapshot { button_down: true, ..clicked_a_clock() };
        assert_eq!(focus_decision(&s), FocusDecision::RetryIn(FOCUS_RETRY_MS));
    }

    #[test]
    fn a_user_who_came_from_the_desktop_is_not_handed_an_old_app() {
        let s = FocusSnapshot { came_from_desktop: true, ..clicked_a_clock() };
        assert_eq!(focus_decision(&s), FocusDecision::Keep);
    }

    #[test]
    fn a_minimized_window_is_never_woken_up() {
        // `IsWindowVisible` 은 최소화된 창에도 참이다 — Win+D 로 치운 앱이 튀어나오면 안 된다.
        let target = FocusTarget { minimized: true, ..app_window() };
        let s = FocusSnapshot { target: Some(target), ..clicked_a_clock() };
        assert_eq!(focus_decision(&s), FocusDecision::Keep);
    }

    #[test]
    fn a_window_on_another_virtual_desktop_is_never_activated() {
        let target = FocusTarget { cloaked: true, ..app_window() };
        let s = FocusSnapshot { target: Some(target), ..clicked_a_clock() };
        assert_eq!(focus_decision(&s), FocusDecision::Keep);
    }

    #[test]
    fn a_closed_or_missing_window_is_skipped() {
        let gone = FocusTarget { alive: false, ..app_window() };
        assert_eq!(
            focus_decision(&FocusSnapshot { target: Some(gone), ..clicked_a_clock() }),
            FocusDecision::Keep
        );
        assert_eq!(
            focus_decision(&FocusSnapshot { target: None, ..clicked_a_clock() }),
            FocusDecision::Keep
        );
    }

    // --- z-order 불변식 판정 ---

    #[cfg(target_os = "windows")]
    fn scan(desktop: isize, desktop_above: bool, others_below: u32) -> ZScan {
        ZScan { desktop, desktop_above, others_below }
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn the_desktop_sitting_above_us_needs_fixing() {
        assert!(needs_fix(&scan(0x10118, true, 0)));
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn a_normal_window_below_us_needs_fixing() {
        assert!(needs_fix(&scan(0x10118, false, 1)));
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn being_directly_above_the_desktop_needs_nothing() {
        assert!(!needs_fix(&scan(0x10118, false, 0)));
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn without_a_desktop_window_we_leave_the_z_order_alone() {
        // 바탕화면을 못 찾았는데 손대면 엉뚱한 창 뒤로 갈 수 있다. 가만히 두는 편이 안전하다.
        assert!(!needs_fix(&scan(0, true, 5)));
    }
}
