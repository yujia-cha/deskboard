//! SMTC 읽기·제어 (Windows 전용). 순수 변환은 `mod.rs` 에 있고 여기서는 WinRT 호출만 한다.

use super::{datetime_to_unix_ms, thumb_data_url, ticks_to_ms, MediaSession, MAX_THUMB_BYTES};
use std::collections::HashMap;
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
}

impl Reader {
    pub fn read(&mut self) -> Result<Vec<MediaSession>, String> {
        if self.manager.is_none() {
            self.manager = Some(manager()?);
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
            match self.read_one(&s, current.as_deref()) {
                Ok(v) => out.push(v),
                Err(e) => log::debug!("세션 하나를 건너뜁니다: {e}"),
            }
        }
        // 사라진 세션의 썸네일은 버린다
        self.thumbs.retain(|id, _| out.iter().any(|s| &s.app_id == id));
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

/// `app_id` 세션에 동작을 보낸다. 앱이 받아들였는지(bool)를 돌려준다.
pub fn control(app_id: &str, action: &str) -> Result<bool, String> {
    let m = manager()?;
    let list = m.GetSessions().map_err(|e| e.to_string())?;
    let session = list
        .into_iter()
        .find(|s| s.SourceAppUserModelId().map(|h| h.to_string() == app_id).unwrap_or(false))
        .ok_or_else(|| "그 앱이 더 이상 재생하고 있지 않습니다".to_string())?;
    let op = match action {
        "toggle" => session.TryTogglePlayPauseAsync(),
        "next" => session.TrySkipNextAsync(),
        "previous" => session.TrySkipPreviousAsync(),
        other => return Err(format!("알 수 없는 동작입니다: {other}")),
    };
    op.and_then(|o| o.get()).map_err(|e| e.to_string())
}
