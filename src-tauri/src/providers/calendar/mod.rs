//! 개인 일정표. SQLite 저장소 + 커맨드. 변경 시 `calendar://changed` 이벤트.

mod recur;
mod remind;
mod store;

use super::Provider;
use std::sync::Mutex;
use std::time::Duration;
use store::{CalendarEvent, CalendarSource, SqliteStore};
use tauri::{AppHandle, Emitter, Manager, State};

pub struct CalendarState(pub Mutex<Box<dyn CalendarSource>>);

pub struct CalendarProvider;

impl Provider for CalendarProvider {
    fn id(&self) -> &'static str {
        "calendar"
    }

    fn start(&self, app: AppHandle) {
        let path = super::data_dir(&app).join("calendar.sqlite");
        let store: Box<dyn CalendarSource> = match SqliteStore::open(&path) {
            Ok(s) => Box::new(s),
            Err(e) => {
                log::error!("calendar: cannot open {} ({e}); falling back to in-memory", path.display());
                Box::new(SqliteStore::in_memory().expect("in-memory sqlite"))
            }
        };
        app.manage(CalendarState(Mutex::new(store)));
        std::thread::Builder::new()
            .name("calendar-remind".into())
            .spawn(move || remind_loop(app))
            .expect("spawn calendar reminder thread");
    }
}

/// 알림 확인 주기. 알림은 분 단위라 30초면 늦어도 30초 안에 뜬다.
const REMIND_TICK: Duration = Duration::from_secs(30);

/// `(지난 확인, 지금]` 에 울릴 회차를 찾아 Windows 알림으로 띄운다 (`remind.rs`).
///
/// 조회 범위는 어제~9일 뒤 — 일주일 전 알림(`MAX_REMIND_MIN`)까지 보려면 그만큼 앞을 봐야 한다.
/// 창이 겹치지 않고 앞으로만 가므로 같은 회차가 두 번 울리지 않는다.
fn remind_loop(app: AppHandle) {
    use chrono::Local;
    let mut last = Local::now().naive_local();
    loop {
        std::thread::sleep(REMIND_TICK);
        let now = Local::now().naive_local();
        // 시계가 뒤로 갔거나(시간대 변경) 잠자기에서 깨어 크게 건너뛰었으면 그 사이 것은 울리지 않는다.
        if now < last || now - last > chrono::Duration::minutes(10) {
            last = now;
            continue;
        }
        let from = (now.date() - chrono::Duration::days(1)).format("%Y-%m-%d").to_string();
        let to = (now.date() + chrono::Duration::days(9)).format("%Y-%m-%d").to_string();
        let events = match list_for_reminders(&app, &from, &to) {
            Ok(v) => v,
            Err(e) => {
                log::warn!("calendar reminders: {e}");
                last = now;
                continue;
            }
        };
        for d in remind::due(&events, last, now) {
            log::info!("calendar reminder: {}", d.key);
            notify(&app, &d.title, &d.body);
        }
        last = now;
    }
}

fn list_for_reminders(app: &AppHandle, from: &str, to: &str) -> Result<Vec<CalendarEvent>, String> {
    let state = app.try_state::<CalendarState>().ok_or("store not ready")?;
    let guard = state.0.lock().map_err(|_| "store poisoned".to_string())?;
    guard.list(from, to).map_err(|e| e.to_string())
}

fn notify(app: &AppHandle, title: &str, body: &str) {
    use tauri_plugin_notification::NotificationExt;
    if let Err(e) = app.notification().builder().title(title).body(body).show() {
        log::warn!("calendar reminder notification failed: {e}");
    }
}

fn lock<'a>(state: &'a State<'_, CalendarState>) -> Result<std::sync::MutexGuard<'a, Box<dyn CalendarSource>>, String> {
    state.0.lock().map_err(|_| "calendar store poisoned".to_string())
}

#[tauri::command]
pub fn calendar_list(state: State<'_, CalendarState>, from: String, to: String) -> Result<Vec<CalendarEvent>, String> {
    lock(&state)?.list(&from, &to).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn calendar_upsert(app: AppHandle, state: State<'_, CalendarState>, event: CalendarEvent) -> Result<CalendarEvent, String> {
    let saved = lock(&state)?.upsert(event).map_err(|e| e.to_string())?;
    let _ = app.emit("calendar://changed", ());
    Ok(saved)
}

/// 반복 회차 하나만 고친다 — 원본에 빠진 회차를 더하고 그 회차를 반복 없는 일정으로 저장한다.
#[tauri::command]
pub fn calendar_detach(app: AppHandle, state: State<'_, CalendarState>, series: CalendarEvent, single: CalendarEvent) -> Result<CalendarEvent, String> {
    let saved = lock(&state)?.detach(series, single).map_err(|e| e.to_string())?;
    let _ = app.emit("calendar://changed", ());
    Ok(saved)
}

#[tauri::command]
/// 지운 일정들(반복 원본이면 떼어 낸 회차까지)을 돌려준다 — 프론트의 되돌리기가 그대로 다시 넣는다.
pub fn calendar_delete(app: AppHandle, state: State<'_, CalendarState>, id: String) -> Result<Vec<CalendarEvent>, String> {
    let removed = lock(&state)?.delete(&id).map_err(|e| e.to_string())?;
    let _ = app.emit("calendar://changed", ());
    Ok(removed)
}
