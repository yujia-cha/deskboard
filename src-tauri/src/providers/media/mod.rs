//! 지금 재생 중 — Windows 미디어 세션(SMTC, `GlobalSystemMediaTransportControlsSessionManager`).
//!
//! **왜 이 방법인가.** YouTube Music 에는 공식 API 가 없고, YouTube Data API 는 "지금 무엇을
//! 재생 중인지" 를 알려 주지 않는다. 반면 브라우저(Chrome·Edge·Firefox)와 YouTube Music 앱은
//! 재생 중인 미디어를 SMTC 에 올린다 — 볼륨 단축키를 누르면 뜨는 그 미디어 카드다.
//! 그래서 로그인·키 없이 제목·채널·썸네일·진행을 읽고 재생/일시정지/다음/이전을 보낼 수 있다.
//!
//! 한계: 브라우저 탭은 **어느 사이트인지 알려 주지 않는다** — 브라우저에서 재생 중인 것은
//! 모두 "브라우저 미디어" 로 보인다. 앱 id 로 구분되는 것은 설치형 YouTube/YouTube Music(PWA·데스크톱 앱)뿐이다.
//! 어떤 세션을 보여 줄지는 프론트(`widgets/media/session.ts`)가 고른다 — 위젯마다 설정이 달라도 된다.
//!
//! 위젯이 떠 있을 때만 1초마다 읽고, **바뀌었을 때만** `media://update` 로 보낸다. 진행 시간은
//! SMTC 의 `LastUpdatedTime` 을 기준으로 프론트가 보간한다. 썸네일은 곡이 바뀔 때만 읽는다.

#[cfg(target_os = "windows")]
mod smtc;

use super::Provider;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// 떠 있는 미디어 위젯 수. 0 이면 아무것도 읽지 않는다.
static ACTIVE: AtomicU32 = AtomicU32::new(0);
/// 다음 틱을 기다리지 말고 바로 읽는다 (위젯이 막 떴거나 제어 직후).
static POLL_NOW: AtomicBool = AtomicBool::new(false);
/// 마지막으로 보낸 목록 — 새로 뜬 위젯이 `media_now` 로 바로 받는다.
static LAST: Mutex<Vec<MediaSession>> = Mutex::new(Vec::new());

const TICK: Duration = Duration::from_millis(1000);
/// 썸네일 최대 크기. 이보다 크면 보내지 않는다 — data URL 로 매번 IPC 를 타기 때문이다.
pub(crate) const MAX_THUMB_BYTES: usize = 512 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
pub struct MediaSession {
    /// SMTC 의 앱 id (`chrome.exe`, `MSEdge`, PWA 면 `Chrome._crx_…`). 제어할 때 이걸로 찾는다.
    pub app_id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub playing: bool,
    /// `updated_at_ms` 시점의 재생 위치
    pub position_ms: i64,
    pub duration_ms: i64,
    /// SMTC 가 위치를 마지막으로 갱신한 시각 (unix ms). 0 이면 모른다.
    pub updated_at_ms: i64,
    /// `data:image/...;base64,...` — 없으면 None
    pub thumb: Option<String>,
    /// 시스템이 "현재 세션" 으로 고른 것 (미디어 키가 향하는 곳)
    pub is_current: bool,
}

/// WinRT `TimeSpan`(100ns 단위)을 ms 로.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) fn ticks_to_ms(ticks: i64) -> i64 {
    ticks / 10_000
}

/// WinRT `DateTime`(1601-01-01 부터 100ns)을 unix ms 로. 0·음수(모름)는 0.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) fn datetime_to_unix_ms(universal_time: i64) -> i64 {
    const EPOCH_DIFF_TICKS: i64 = 116_444_736_000_000_000;
    if universal_time <= EPOCH_DIFF_TICKS {
        return 0;
    }
    (universal_time - EPOCH_DIFF_TICKS) / 10_000
}

/// 썸네일 바이트를 data URL 로. 이미지가 아니거나 너무 크면 None.
///
/// 내용 형식은 세션이 정한 문자열이라 믿지 않는다 — `image/` 로 시작하고 안전한 글자만 있을 때만 쓴다.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) fn thumb_data_url(content_type: &str, bytes: &[u8]) -> Option<String> {
    use base64::Engine;
    if bytes.is_empty() || bytes.len() > MAX_THUMB_BYTES {
        return None;
    }
    let ct = content_type.trim().to_ascii_lowercase();
    let ct = if ct.is_empty() { "image/png".to_string() } else { ct };
    let safe = ct.starts_with("image/")
        && ct.len() <= 32
        && ct.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '+' | '-' | '.'));
    if !safe {
        return None;
    }
    Some(format!("data:{ct};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

pub struct MediaProvider;

impl Provider for MediaProvider {
    fn id(&self) -> &'static str {
        "media"
    }
    fn start(&self, app: AppHandle) {
        let spawned = std::thread::Builder::new().name("media".into()).spawn(move || {
            #[cfg(target_os = "windows")]
            let mut reader = smtc::Reader::default();
            loop {
                std::thread::sleep(TICK);
                let now = POLL_NOW.swap(false, Ordering::Relaxed);
                if ACTIVE.load(Ordering::Relaxed) == 0 && !now {
                    continue;
                }
                #[cfg(target_os = "windows")]
                let sessions = match reader.read() {
                    Ok(s) => s,
                    Err(e) => {
                        log::warn!("미디어 세션을 읽지 못했습니다: {e}");
                        continue;
                    }
                };
                #[cfg(not(target_os = "windows"))]
                let sessions: Vec<MediaSession> = Vec::new();
                publish(&app, sessions);
            }
        });
        if let Err(e) = spawned {
            log::error!("미디어 스레드를 시작하지 못했습니다: {e}");
        }
    }
}

/// 바뀌었을 때만 보낸다 — 매초 보내면 위젯 전체가 매초 다시 그려진다.
fn publish(app: &AppHandle, sessions: Vec<MediaSession>) {
    let Ok(mut last) = LAST.lock() else { return };
    if *last == sessions {
        return;
    }
    *last = sessions.clone();
    drop(last);
    let _ = app.emit("media://update", sessions);
}

/// 위젯이 뜨고 질 때 부른다 (`invokeInOrder`).
#[tauri::command]
pub fn media_set_active(active: bool) {
    if active {
        ACTIVE.fetch_add(1, Ordering::Relaxed);
        POLL_NOW.store(true, Ordering::Relaxed);
    } else {
        let _ = ACTIVE.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |n| Some(n.saturating_sub(1)));
    }
}

/// 마지막으로 읽은 목록 — 위젯이 막 떴을 때 이벤트를 기다리지 않고 그린다.
#[tauri::command]
pub fn media_now() -> Vec<MediaSession> {
    LAST.lock().map(|l| l.clone()).unwrap_or_default()
}

/// 재생 제어. `action` = `toggle` | `next` | `previous`.
///
/// WinRT 비동기를 기다리므로 메인 스레드를 막지 않게 블로킹 풀에서 돈다.
#[tauri::command]
pub async fn media_control(app_id: String, action: String) -> Result<(), String> {
    if !matches!(action.as_str(), "toggle" | "next" | "previous") {
        return Err(format!("알 수 없는 동작입니다: {action}"));
    }
    #[cfg(target_os = "windows")]
    {
        let ok = tauri::async_runtime::spawn_blocking(move || smtc::control(&app_id, &action))
            .await
            .map_err(|e| e.to_string())??;
        POLL_NOW.store(true, Ordering::Relaxed);
        if !ok {
            return Err("이 앱이 그 동작을 받지 않았습니다".into());
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app_id;
        Err("Windows 에서만 지원합니다".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timespan_ticks_become_milliseconds() {
        // Arrange: 3분 40초 = 220초 = 2_200_000_000 ticks
        let ticks = 2_200_000_000;
        // Act
        let ms = ticks_to_ms(ticks);
        // Assert
        assert_eq!(ms, 220_000);
    }

    #[test]
    fn datetime_converts_to_unix_ms_and_unknown_is_zero() {
        // 2021-01-01T00:00:00Z = 1_609_459_200_000 ms
        let ut = 116_444_736_000_000_000 + 1_609_459_200_000 * 10_000;
        assert_eq!(datetime_to_unix_ms(ut), 1_609_459_200_000);
        assert_eq!(datetime_to_unix_ms(0), 0);
        assert_eq!(datetime_to_unix_ms(-5), 0);
    }

    #[test]
    fn thumbnail_becomes_a_data_url() {
        let url = thumb_data_url("image/jpeg", &[1, 2, 3]).unwrap();
        assert_eq!(url, "data:image/jpeg;base64,AQID");
    }

    #[test]
    fn thumbnail_without_content_type_is_treated_as_png() {
        assert!(thumb_data_url("", &[1]).unwrap().starts_with("data:image/png;base64,"));
    }

    #[test]
    fn thumbnail_rejects_non_images_odd_types_and_oversize() {
        assert_eq!(thumb_data_url("text/html", &[1]), None);
        assert_eq!(thumb_data_url("image/png;x=\"<script>\"", &[1]), None);
        assert_eq!(thumb_data_url("image/png", &[]), None);
        assert_eq!(thumb_data_url("image/png", &vec![0u8; MAX_THUMB_BYTES + 1]), None);
        assert!(thumb_data_url("image/png", &vec![0u8; MAX_THUMB_BYTES]).is_some());
    }
}
