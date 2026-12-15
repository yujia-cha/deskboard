//! Google 캘린더 (읽기 전용) — 캘린더 위젯이 로컬 일정과 함께 그린다.
//!
//! - 로그인: 데스크톱 OAuth + PKCE, 루프백 리다이렉트(`auth.rs`). 토큰은 `google.dat`(DPAPI).
//! - 조회: 위젯이 `gcal_list(from, to)` 로 **화면 범위만** 묻는다. 결과는 범위별로 5분 캐시 —
//!   로컬 일정을 고칠 때마다 위젯이 다시 읽어도 구글을 다시 부르지 않는다.
//! - 실패해도 위젯은 멈추지 않는다: 지난 결과가 있으면 그것을 `stale` 로 돌려주고 이유를 함께 보낸다.
//! - 이벤트: `gcal://status`(연결 상태), `gcal://changed`(연결·해제 — 위젯이 다시 읽는다).

mod auth;
mod parse;

use super::Provider;
use auth::{AuthError, AuthFile, Token};
use parse::{ApiFailure, CalInfo, GoogleEvent};
use serde::{de::DeserializeOwned, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

const API: &str = "https://www.googleapis.com/calendar/v3";
const LOGIN_TIMEOUT: Duration = Duration::from_secs(180);
/// 같은 범위를 이 안에 다시 물으면 캐시로 답한다. 구글 일정은 다른 기기에서 바뀌므로 너무 길게 두지 않는다.
const EVENTS_TTL: Duration = Duration::from_secs(5 * 60);
/// 캘린더 목록(어느 캘린더를 볼지)은 드물게 바뀐다.
const CALENDARS_TTL: Duration = Duration::from_secs(30 * 60);
/// 월 넘기기를 몇 번 해도 메모리가 계속 늘지 않게.
const CACHE_MAX: usize = 8;
/// 캘린더 하나에서 읽는 최대 쪽 수(쪽당 250개) — 한 화면(6주)에 이보다 많을 일은 없다.
const MAX_PAGES: usize = 4;

#[derive(Debug, Clone, Serialize, Default)]
pub struct Status {
    pub client_id: String,
    /// 클라이언트 secret 을 저장해 두었는가 (값 자체는 프론트로 보내지 않는다).
    pub has_secret: bool,
    pub connected: bool,
    pub login_in_progress: bool,
    pub account: String,
    pub error: Option<String>,
    /// 마지막으로 구글에서 읽어 온 시각(unix 초).
    pub last_sync: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct ListResult {
    pub events: Vec<GoogleEvent>,
    /// 이번에 새로 읽지 못하고 예전 결과를 돌려줬다.
    pub stale: bool,
    pub error: Option<String>,
    /// 이 결과를 구글에서 읽은 시각(unix 초). 연결 안 됨이면 None.
    pub fetched_at: Option<u64>,
}

struct Cached {
    at: Instant,
    fetched_at: u64,
    events: Vec<GoogleEvent>,
}

struct Inner {
    path: PathBuf,
    file: AuthFile,
    status: Status,
    cancel_login: Arc<AtomicBool>,
    calendars: Option<(Instant, Vec<CalInfo>)>,
    cache: HashMap<(String, String), Cached>,
    backoff_until: Option<Instant>,
}

pub struct GcalState {
    inner: Arc<Mutex<Inner>>,
    http: reqwest::Client,
}

pub struct GcalProvider;

impl Provider for GcalProvider {
    fn id(&self) -> &'static str {
        "gcal"
    }

    fn start(&self, app: AppHandle) {
        let path = auth::auth_path(&super::data_dir(&app));
        let file = auth::load(&path);
        let status = Status {
            client_id: file.client_id.clone(),
            has_secret: !file.client_secret.is_empty(),
            connected: file.token.is_some(),
            account: file.account.clone(),
            ..Default::default()
        };
        let inner = Inner {
            path, file, status, cancel_login: Arc::new(AtomicBool::new(false)),
            calendars: None, cache: HashMap::new(), backoff_until: None,
        };
        let http = reqwest::Client::builder().timeout(Duration::from_secs(15)).build().expect("reqwest");
        app.manage(GcalState { inner: Arc::new(Mutex::new(inner)), http });
    }
}

fn emit_status(app: &AppHandle) {
    if let Some(st) = app.try_state::<GcalState>() {
        if let Ok(i) = st.inner.lock() {
            let _ = app.emit("gcal://status", &i.status);
        }
    }
}

/// 호출 하나가 실패한 이유. 사용자에게 보일 문장으로 끝난다.
#[derive(Debug)]
enum FetchError {
    Auth(AuthError),
    Api(ApiFailure),
    Offline,
    Other(String),
}

impl std::fmt::Display for FetchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FetchError::Auth(e) => write!(f, "{e}"),
            FetchError::Api(ApiFailure::Unauthorized) => write!(f, "구글이 인증을 거부했어요. 다시 연결해 주세요"),
            FetchError::Api(ApiFailure::RateLimited) => write!(f, "요청이 너무 많아 잠시 쉬어요"),
            FetchError::Api(ApiFailure::Forbidden(m)) | FetchError::Api(ApiFailure::Other(m)) => write!(f, "{m}"),
            FetchError::Offline => write!(f, "인터넷에 연결할 수 없어요"),
            FetchError::Other(m) => write!(f, "{m}"),
        }
    }
}

impl From<reqwest::Error> for FetchError {
    fn from(e: reqwest::Error) -> Self {
        if e.is_connect() || e.is_timeout() { FetchError::Offline } else { FetchError::Other(format!("네트워크 오류: {e}")) }
    }
}

/// 유효한 access token. 만료가 가까우면 갱신해 저장한다. 리프레시가 거부되면 연결을 끊은 상태로 바꾼다.
async fn access_token(app: &AppHandle, force_refresh: bool) -> Result<String, FetchError> {
    let st = app.state::<GcalState>();
    let (file, path) = {
        let i = st.inner.lock().map_err(|_| FetchError::Other("state poisoned".into()))?;
        (i.file.clone(), i.path.clone())
    };
    let Some(token) = file.token.clone() else { return Err(FetchError::Auth(AuthError::Revoked)) };
    if !force_refresh && !token.expires_soon(auth::now_secs()) {
        return Ok(token.access_token);
    }
    match auth::refresh(&st.http, &file, &token).await {
        Ok(new) => {
            if let Ok(mut i) = st.inner.lock() {
                i.file.token = Some(new.clone());
                if let Err(e) = auth::save(&path, &i.file) {
                    log::warn!("google: 토큰 저장 실패: {e}");
                }
            }
            Ok(new.access_token)
        }
        Err(AuthError::Revoked) => {
            log::warn!("google: refresh token rejected");
            if let Ok(mut i) = st.inner.lock() {
                i.file.token = None;
                let _ = auth::save(&path, &i.file);
                i.status.connected = false;
                i.status.error = Some(AuthError::Revoked.to_string());
                i.cache.clear();
                i.calendars = None;
            }
            emit_status(app);
            Err(FetchError::Auth(AuthError::Revoked))
        }
        Err(AuthError::Offline) => Err(FetchError::Offline),
        Err(e) => Err(FetchError::Auth(e)),
    }
}

async fn get_json<T: DeserializeOwned>(http: &reqwest::Client, token: &str, url: url::Url) -> Result<T, FetchError> {
    let res = http.get(url).bearer_auth(token).send().await?;
    let status = res.status().as_u16();
    let body = res.text().await?;
    if !(200..300).contains(&status) {
        return Err(FetchError::Api(parse::classify(status, &body)));
    }
    serde_json::from_str(&body).map_err(|e| FetchError::Other(format!("구글 응답 형식 오류: {e}")))
}

/// 401 이면 토큰을 갱신해 **한 번만** 다시 시도한다.
async fn get_authed<T: DeserializeOwned>(app: &AppHandle, url: url::Url) -> Result<T, FetchError> {
    let http = app.state::<GcalState>().http.clone();
    let token = access_token(app, false).await?;
    match get_json(&http, &token, url.clone()).await {
        Err(FetchError::Api(ApiFailure::Unauthorized)) => {
            let token = access_token(app, true).await?;
            get_json(&http, &token, url).await
        }
        r => r,
    }
}

/// 볼 캘린더 목록 (30분 캐시). 처음 읽을 때 계정 이메일도 채운다.
async fn calendars(app: &AppHandle) -> Result<Vec<CalInfo>, FetchError> {
    let st = app.state::<GcalState>();
    if let Ok(i) = st.inner.lock() {
        if let Some((at, list)) = &i.calendars {
            if at.elapsed() < CALENDARS_TTL {
                return Ok(list.clone());
            }
        }
    }
    let mut entries = Vec::new();
    let mut page: Option<String> = None;
    for _ in 0..MAX_PAGES {
        let mut url = url::Url::parse(&format!("{API}/users/me/calendarList")).unwrap();
        url.query_pairs_mut().append_pair("minAccessRole", "reader").append_pair("maxResults", "250");
        if let Some(p) = &page {
            url.query_pairs_mut().append_pair("pageToken", p);
        }
        let list: parse::CalendarList = get_authed(app, url).await?;
        entries.extend(list.items);
        page = list.next_page_token;
        if page.is_none() {
            break;
        }
    }
    let shown = parse::shown_calendars(&entries);
    let account = parse::account_of(&entries);
    let mut changed = false;
    if let Ok(mut i) = st.inner.lock() {
        i.calendars = Some((Instant::now(), shown.clone()));
        if !account.is_empty() && i.file.account != account {
            i.file.account = account.clone();
            i.status.account = account;
            let _ = auth::save(&i.path, &i.file);
            changed = true;
        }
    }
    if changed {
        emit_status(app);
    }
    Ok(shown)
}

async fn fetch_events(app: &AppHandle, time_min: &str, time_max: &str) -> Result<Vec<GoogleEvent>, FetchError> {
    let tz = chrono::Local;
    let mut out = Vec::new();
    for cal in calendars(app).await? {
        let mut page: Option<String> = None;
        for _ in 0..MAX_PAGES {
            // 캘린더 id 에는 '@'·'#' 이 들어간다 — 경로 조각으로 인코딩한다
            let mut url = url::Url::parse(&format!("{API}/calendars/")).unwrap();
            url.path_segments_mut().unwrap().pop_if_empty().push(&cal.id).push("events");
            url.query_pairs_mut()
                .append_pair("timeMin", time_min)
                .append_pair("timeMax", time_max)
                .append_pair("singleEvents", "true") // 반복은 구글이 회차로 펼쳐 준다
                .append_pair("orderBy", "startTime")
                .append_pair("maxResults", "250")
                .append_pair("fields", "nextPageToken,items(id,status,summary,description,htmlLink,start,end)");
            if let Some(p) = &page {
                url.query_pairs_mut().append_pair("pageToken", p);
            }
            let list: parse::EventList = get_authed(app, url).await?;
            out.extend(list.items.iter().filter_map(|e| parse::convert(e, &cal, &tz)));
            page = list.next_page_token;
            if page.is_none() {
                break;
            }
        }
    }
    Ok(out)
}

// --- 커맨드 ---------------------------------------------------------------

#[tauri::command]
pub fn gcal_status(state: State<'_, GcalState>) -> Status {
    state.inner.lock().map(|i| i.status.clone()).unwrap_or_default()
}

/// 화면 범위 `[from, to)` 의 구글 일정. 연결돼 있지 않으면 빈 목록(오류 아님).
/// 실패는 `Err` 가 아니라 `error` 로 돌려준다 — 위젯은 로컬 일정을 계속 보여 줘야 한다.
#[tauri::command]
pub async fn gcal_list(app: AppHandle, from: String, to: String, force: Option<bool>) -> Result<ListResult, String> {
    let st = app.state::<GcalState>();
    let key = (from.clone(), to.clone());
    let (time_min, time_max) = parse::range_bounds(&from, &to, &chrono::Local)?;
    {
        let i = st.inner.lock().map_err(|_| "state poisoned")?;
        if i.file.token.is_none() {
            return Ok(ListResult::default());
        }
        let cached = i.cache.get(&key);
        let fresh = cached.is_some_and(|c| c.at.elapsed() < EVENTS_TTL);
        let backing_off = i.backoff_until.is_some_and(|t| Instant::now() < t);
        if let Some(c) = cached {
            if (fresh && !force.unwrap_or(false)) || backing_off {
                return Ok(ListResult { events: c.events.clone(), stale: !fresh, error: None, fetched_at: Some(c.fetched_at) });
            }
        }
    }

    match fetch_events(&app, &time_min, &time_max).await {
        Ok(events) => {
            let now = auth::now_secs();
            let had_error = {
                let mut i = st.inner.lock().map_err(|_| "state poisoned")?;
                if i.cache.len() >= CACHE_MAX && !i.cache.contains_key(&key) {
                    if let Some(oldest) = i.cache.iter().min_by_key(|(_, c)| c.at).map(|(k, _)| k.clone()) {
                        i.cache.remove(&oldest);
                    }
                }
                i.cache.insert(key, Cached { at: Instant::now(), fetched_at: now, events: events.clone() });
                i.status.last_sync = Some(now);
                i.backoff_until = None;
                i.status.error.take().is_some()
            };
            if had_error {
                emit_status(&app);
            }
            Ok(ListResult { events, stale: false, error: None, fetched_at: Some(now) })
        }
        Err(e) => {
            log::warn!("google calendar: {e}");
            let msg = e.to_string();
            let mut i = st.inner.lock().map_err(|_| "state poisoned")?;
            if matches!(e, FetchError::Api(ApiFailure::RateLimited)) {
                i.backoff_until = Some(Instant::now() + Duration::from_secs(5 * 60));
            }
            // 오프라인은 연결 상태 문제가 아니다 — 연결 대화상자에는 남기지 않는다
            if !matches!(e, FetchError::Offline) {
                i.status.error = Some(msg.clone());
            }
            let stale = i.cache.get(&key).map(|c| (c.events.clone(), c.fetched_at));
            drop(i);
            emit_status(&app);
            Ok(match stale {
                Some((events, at)) => ListResult { events, stale: true, error: Some(msg), fetched_at: Some(at) },
                None => ListResult { events: Vec::new(), stale: true, error: Some(msg), fetched_at: None },
            })
        }
    }
}

/// 브라우저로 연결한다. 완료/실패는 `gcal://status` 로 알린다.
/// `client_secret` 이 비어 있으면 저장해 둔 값을 쓴다 (다시 연결할 때 또 붙여 넣지 않게).
#[tauri::command]
pub async fn gcal_login(app: AppHandle, state: State<'_, GcalState>, client_id: String, client_secret: Option<String>) -> Result<(), String> {
    let client_id = client_id.trim().to_string();
    if client_id.is_empty() {
        return Err("Client ID 를 입력하세요".into());
    }
    if !client_id.ends_with(".apps.googleusercontent.com") {
        return Err("Client ID 는 ….apps.googleusercontent.com 으로 끝나야 해요".into());
    }
    // 빈 포트를 OS 가 고른다 — 데스크톱 클라이언트는 루프백 포트를 등록하지 않아도 된다
    let server = tiny_http::Server::http(("127.0.0.1", 0)).map_err(|e| format!("로그인용 포트를 열 수 없습니다 ({e})"))?;
    let port = server.server_addr().to_ip().map(|a| a.port()).ok_or("로그인용 포트를 알 수 없습니다")?;
    let redirect = auth::redirect_uri(port);

    let cancel = Arc::new(AtomicBool::new(false));
    let file = {
        let mut i = state.inner.lock().map_err(|_| "state poisoned")?;
        if i.status.login_in_progress {
            return Err("이미 연결 중입니다".into());
        }
        if i.file.client_id != client_id {
            i.file.client_secret.clear(); // 다른 클라이언트의 secret 을 섞어 보내지 않는다
        }
        if let Some(s) = client_secret.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
            i.file.client_secret = s;
        }
        i.file.client_id = client_id.clone();
        i.status.client_id = client_id.clone();
        i.status.has_secret = !i.file.client_secret.is_empty();
        i.status.login_in_progress = true;
        i.status.error = None;
        i.cancel_login = cancel.clone();
        let _ = auth::save(&i.path, &i.file);
        i.file.clone()
    };
    emit_status(&app);

    let (verifier, challenge) = super::oauth::pkce_pair();
    let csrf = super::oauth::random_state();
    let url = auth::authorize_url(&client_id, &redirect, &csrf, &challenge);
    if let Err(e) = tauri_plugin_opener::open_url(&url, None::<&str>) {
        log::warn!("open browser failed: {e}");
    }

    let http = state.http.clone();
    let inner = state.inner.clone();
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        use super::oauth::CallbackError;
        let code = tokio::task::spawn_blocking(move || {
            super::oauth::wait_for_code(&server, &csrf, &cancel, LOGIN_TIMEOUT, "#4285F4")
        })
        .await
        .unwrap_or(Err(CallbackError::Rejected("콜백 스레드 오류".into())))
        .map_err(|e| match e {
            CallbackError::Cancelled => AuthError::Cancelled,
            CallbackError::Timeout => AuthError::Timeout,
            CallbackError::Rejected(m) => AuthError::Invalid(m),
            CallbackError::Io(e) => AuthError::Io(e),
        });
        let result: Result<Token, AuthError> = match code {
            Ok(code) => auth::exchange_code(&http, &file, &redirect, &code, &verifier).await,
            Err(e) => Err(e),
        };
        let ok = {
            let Ok(mut i) = inner.lock() else { return };
            i.status.login_in_progress = false;
            match result {
                Ok(t) => {
                    i.file.token = Some(t);
                    i.status.connected = true;
                    i.status.error = None;
                    i.cache.clear();
                    i.calendars = None;
                    if let Err(e) = auth::save(&i.path, &i.file) {
                        i.status.error = Some(format!("토큰을 저장하지 못했어요 — 앱을 다시 켜면 다시 연결해야 해요 ({e})"));
                    }
                    true
                }
                // 취소는 사용자가 한 일이다 — 오류로 보이지 않는다
                Err(AuthError::Cancelled) => false,
                Err(e) => {
                    i.status.error = Some(e.to_string());
                    false
                }
            }
        };
        emit_status(&app2);
        if ok {
            let _ = calendars(&app2).await; // 계정 이메일을 채운다
            let _ = app2.emit("gcal://changed", ());
        }
    });
    Ok(())
}

#[tauri::command]
pub fn gcal_cancel_login(state: State<'_, GcalState>) {
    if let Ok(i) = state.inner.lock() {
        i.cancel_login.store(true, Ordering::Relaxed);
    }
}

/// 연결 해제 — 구글에 토큰 폐기를 요청하고(실패해도 진행) 로컬 토큰·캐시를 지운다.
/// Client ID/secret 은 남겨 둔다: 다시 연결할 때 또 붙여 넣지 않게.
#[tauri::command]
pub async fn gcal_logout(app: AppHandle, state: State<'_, GcalState>) -> Result<(), String> {
    let token = {
        let mut i = state.inner.lock().map_err(|_| "state poisoned")?;
        let t = i.file.token.take();
        i.file.account.clear();
        i.status.connected = false;
        i.status.account.clear();
        i.status.error = None;
        i.status.last_sync = None;
        i.cache.clear();
        i.calendars = None;
        auth::save(&i.path, &i.file).map_err(|e| e.to_string())?;
        t
    };
    emit_status(&app);
    let _ = app.emit("gcal://changed", ());
    if let Some(t) = token {
        if let Err(e) = auth::revoke(&state.http, &t).await {
            log::warn!("google: revoke failed: {e}");
        }
    }
    Ok(())
}
