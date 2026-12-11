//! SMTC 읽기·제어 (Windows 전용). 순수 변환은 `mod.rs` 에 있고 여기서는 WinRT 호출만 한다.

use super::{datetime_to_unix_ms, seek_ticks, thumb_data_url, ticks_to_ms, wake, MediaSession, MAX_THUMB_BYTES};
use std::collections::HashMap;
use windows::Foundation::TypedEventHandler;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};
use windows::Storage::Streams::{DataReader, IRandomAccessStreamReference};

fn manager() -> Result<Manager, String> {
    Manager::RequestAsync()
        .and_then(|op| op.get())
        .map_err(|e| format!("미디어 세션 관리자: {e}"))
}

/// 세션 목록을 읽는다. 썸네일은 곡이 바뀐 세션만 다시 읽는다.
#[derive(Default)]
pub struct Reader {
    manager: Option<Manager>,
    /// app_id → (곡 키, 썸네일)
    thumbs: HashMap<String, (String, Option<String>)>,
    /// 변경 이벤트를 걸어 둔 세션(app_id → 세션). 세션 객체를 쥐고 있어야 핸들러가 산다.
    hooked: HashMap<String, Session>,
}

/// 세션의 변경 이벤트가 오면 읽기 스레드를 깨운다 — 재생 시작·시크가 다음 주기를 기다리지 않는다.
fn hook_session(s: &Session) -> windows::core::Result<()> {
    s.PlaybackInfoChanged(&TypedEventHandler::new(|_, _| { wake(); Ok(()) }))?;
    s.TimelinePropertiesChanged(&TypedEventHandler::new(|_, _| { wake(); Ok(()) }))?;
    s.MediaPropertiesChanged(&TypedEventHandler::new(|_, _| { wake(); Ok(()) }))?;
    Ok(())
}

fn hook_manager(m: &Manager) -> windows::core::Result<()> {
    m.SessionsChanged(&TypedEventHandler::new(|_, _| { wake(); Ok(()) }))?;
    m.CurrentSessionChanged(&TypedEventHandler::new(|_, _| { wake(); Ok(()) }))?;
    Ok(())
}

impl Reader {
    pub fn read(&mut self) -> Result<Vec<MediaSession>, String> {
        if self.manager.is_none() {
            let m = manager()?;
            // 이벤트를 못 걸어도 1초 주기로는 돈다 — 실패는 기록만.
            if let Err(e) = hook_manager(&m) {
                log::debug!("미디어 세션 관리자 이벤트를 걸지 못했습니다: {e}");
            }
            self.hooked.clear();
            self.manager = Some(m);
        }
        let m = self.manager.as_ref().expect("방금 채웠다");
        let list = match m.GetSessions() {
            Ok(l) => l,
            Err(e) => {
                // 관리자가 죽었을 수 있다(explorer 재시작 등) — 다음 틱에 새로 얻는다.
                self.manager = None;
                return Err(e.to_string());
            }
        };
        let current = m
            .GetCurrentSession()
            .ok()
            .and_then(|s| s.SourceAppUserModelId().ok())
            .map(|h| h.to_string());

        let mut out = Vec::new();
        for s in &list {
            if let Ok(id) = s.SourceAppUserModelId().map(|h| h.to_string()) {
                if let std::collections::hash_map::Entry::Vacant(slot) = self.hooked.entry(id) {
                    if let Err(e) = hook_session(&s) {
                        log::debug!("세션 이벤트를 걸지 못했습니다({}): {e}", slot.key());
                    }
                    slot.insert(s.clone());
                }
            }
            match self.read_one(&s, current.as_deref()) {
                Ok(v) => out.push(v),
                Err(e) => log::debug!("세션 하나를 건너뜁니다: {e}"),
            }
        }
        // 사라진 세션의 썸네일은 버린다
        self.thumbs.retain(|id, _| out.iter().any(|s| &s.app_id == id));
        self.hooked.retain(|id, _| out.iter().any(|s| &s.app_id == id));
        Ok(out)
    }

    fn read_one(&mut self, s: &Session, current: Option<&str>) -> windows::core::Result<MediaSession> {
        let app_id = s.SourceAppUserModelId()?.to_string();
        let props = s.TryGetMediaPropertiesAsync()?.get()?;
        let title = props.Title()?.to_string();
        let artist = props.Artist()?.to_string();
        let album = props.AlbumTitle().map(|h| h.to_string()).unwrap_or_default();
        let playing = s.GetPlaybackInfo().and_then(|p| p.PlaybackStatus()).map(|st| st == Status::Playing).unwrap_or(false);
        let (position_ms, duration_ms, updated_at_ms) = match s.GetTimelineProperties() {
            Ok(t) => {
                let start = t.StartTime().map(|d| d.Duration).unwrap_or(0);
                let end = t.EndTime().map(|d| d.Duration).unwrap_or(0);
                let pos = t.Position().map(|d| d.Duration).unwrap_or(0);
                let at = t.LastUpdatedTime().map(|d| d.UniversalTime).unwrap_or(0);
                (ticks_to_ms(pos - start).max(0), ticks_to_ms(end - start).max(0), datetime_to_unix_ms(at))
            }
            Err(_) => (0, 0, 0),
        };

        let key = format!("{title}\u{1f}{artist}");
        let thumb = match self.thumbs.get(&app_id) {
            Some((k, t)) if *k == key => t.clone(),
            _ => {
                let t = props.Thumbnail().ok().and_then(|r| read_thumb(&r));
                self.thumbs.insert(app_id.clone(), (key, t.clone()));
                t
            }
        };

        Ok(MediaSession {
            is_current: current == Some(app_id.as_str()),
            app_id,
            title,
            artist,
            album,
            playing,
            position_ms,
            duration_ms,
            updated_at_ms,
            thumb,
        })
    }
}

fn read_thumb(r: &IRandomAccessStreamReference) -> Option<String> {
    let stream = r.OpenReadAsync().ok()?.get().ok()?;
    let size = stream.Size().ok()? as usize;
    if size == 0 || size > MAX_THUMB_BYTES {
        return None;
    }
    let ct = stream.ContentType().map(|h| h.to_string()).unwrap_or_default();
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0).ok()?).ok()?;
    let n = reader.LoadAsync(size as u32).ok()?.get().ok()? as usize;
    let mut buf = vec![0u8; n];
    reader.ReadBytes(&mut buf).ok()?;
    thumb_data_url(&ct, &buf)
}

fn find_session(app_id: &str) -> Result<Session, String> {
    let m = manager()?;
    let list = m.GetSessions().map_err(|e| e.to_string())?;
    list.into_iter()
        .find(|s| s.SourceAppUserModelId().map(|h| h.to_string() == app_id).unwrap_or(false))
        .ok_or_else(|| "그 앱이 더 이상 재생하고 있지 않습니다".to_string())
}

/// 재생 위치를 옮긴다. 앱이 받아들였는지(bool)를 돌려준다.
pub fn seek(app_id: &str, position_ms: i64) -> Result<bool, String> {
    let session = find_session(app_id)?;
    let t = session.GetTimelineProperties().map_err(|e| e.to_string())?;
    let start = t.StartTime().map(|d| d.Duration).unwrap_or(0);
    let end = t.EndTime().map(|d| d.Duration).unwrap_or(0);
    session
        .TryChangePlaybackPositionAsync(seek_ticks(start, end, position_ms))
        .and_then(|o| o.get())
        .map_err(|e| e.to_string())
}

/// `app_id` 세션에 동작을 보낸다. 앱이 받아들였는지(bool)를 돌려준다.
pub fn control(app_id: &str, action: &str) -> Result<bool, String> {
    let session = find_session(app_id)?;
    let op = match action {
        "toggle" => session.TryTogglePlayPauseAsync(),
        "next" => session.TrySkipNextAsync(),
        "previous" => session.TrySkipPreviousAsync(),
        other => return Err(format!("알 수 없는 동작입니다: {other}")),
    };
    op.and_then(|o| o.get()).map_err(|e| e.to_string())
}
