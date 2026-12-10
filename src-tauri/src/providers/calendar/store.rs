//! 일정 저장소. `CalendarSource` 트레이트 뒤에 SQLite 구현을 둔다 (추후 Google Calendar 등 추가 가능).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CalendarEvent {
    /// 비어 있으면 upsert 시 새 id 발급
    #[serde(default)]
    pub id: String,
    pub title: String,
    /// ISO-8601 로컬 시각 문자열 (`2026-09-14T09:00`). 종일 일정은 `2026-09-14`.
    pub starts_at: String,
    pub ends_at: String,
    #[serde(default)]
    pub all_day: bool,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, thiserror::Error)]
pub enum CalendarError {
    #[error("db: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("{0}")]
    Invalid(String),
}

pub trait CalendarSource: Send {
    /// `[from, to)` 와 **겹치는** 일정 — `starts_at < to AND ends_at >= from`.
    /// 시작만 보면 지난달에 시작해 이번 달까지 이어지는 일정이 화면에 오지 않는다.
    /// (문자열 비교; ISO 로컬 형식이라 사전순 = 시간순. 종일 일정의 종료일은 그날 포함이므로
    /// `"2026-12-15" >= "2026-12-15"` 처럼 날짜만 있어도 맞게 비교된다.)
    fn list(&self, from: &str, to: &str) -> Result<Vec<CalendarEvent>, CalendarError>;
    fn upsert(&mut self, ev: CalendarEvent) -> Result<CalendarEvent, CalendarError>;
    fn delete(&mut self, id: &str) -> Result<bool, CalendarError>;
}

pub struct SqliteStore {
    conn: Connection,
}

impl SqliteStore {
    pub fn open(path: &Path) -> Result<Self, CalendarError> {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let conn = Connection::open(path)?;
        Self::init(conn)
    }

    pub fn in_memory() -> Result<Self, CalendarError> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self, CalendarError> {
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE IF NOT EXISTS events (
               id TEXT PRIMARY KEY,
               title TEXT NOT NULL,
               starts_at TEXT NOT NULL,
               ends_at TEXT NOT NULL,
               all_day INTEGER NOT NULL DEFAULT 0,
               color TEXT NOT NULL DEFAULT '',
               note TEXT NOT NULL DEFAULT '',
               created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
               updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
             );
             CREATE INDEX IF NOT EXISTS idx_events_starts ON events(starts_at);
             CREATE INDEX IF NOT EXISTS idx_events_ends ON events(ends_at);",
        )?;
        Ok(Self { conn })
    }
}

fn validate(ev: &CalendarEvent) -> Result<(), CalendarError> {
    if ev.title.trim().is_empty() {
        return Err(CalendarError::Invalid("제목이 비어 있습니다".into()));
    }
    if ev.starts_at.is_empty() || ev.ends_at.is_empty() {
        return Err(CalendarError::Invalid("시작/종료 시각이 필요합니다".into()));
    }
    let (start, end) = (parse_when(&ev.starts_at, ev.all_day)?, parse_when(&ev.ends_at, ev.all_day)?);
    if end < start {
        return Err(CalendarError::Invalid("종료가 시작보다 빠를 수 없어요".into()));
    }
    Ok(())
}

/// 저장 형식 검사 — 종일은 `2026-12-11`, 아니면 `2026-12-11T09:00`(초는 있어도 됨).
/// 형식이 섞이면 문자열 비교(정렬·겹침 조회)가 어긋나므로 여기서 막는다.
fn parse_when(s: &str, all_day: bool) -> Result<chrono::NaiveDateTime, CalendarError> {
    use chrono::{NaiveDate, NaiveDateTime};
    let bad = || CalendarError::Invalid(format!("날짜 형식이 잘못됐습니다: {s}"));
    if all_day {
        return NaiveDate::parse_from_str(s, "%Y-%m-%d").map(|d| d.and_hms_opt(0, 0, 0).unwrap()).map_err(|_| bad());
    }
    NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M")
        .or_else(|_| NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S"))
        .map_err(|_| bad())
}

impl CalendarSource for SqliteStore {
    fn list(&self, from: &str, to: &str) -> Result<Vec<CalendarEvent>, CalendarError> {
        let mut st = self.conn.prepare(
            "SELECT id, title, starts_at, ends_at, all_day, color, note FROM events
             WHERE starts_at < ?2 AND ends_at >= ?1 ORDER BY all_day DESC, starts_at",
        )?;
        let rows = st.query_map(params![from, to], |r| {
            Ok(CalendarEvent {
                id: r.get(0)?, title: r.get(1)?, starts_at: r.get(2)?, ends_at: r.get(3)?,
                all_day: r.get::<_, i64>(4)? != 0, color: r.get(5)?, note: r.get(6)?,
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    fn upsert(&mut self, mut ev: CalendarEvent) -> Result<CalendarEvent, CalendarError> {
        validate(&ev)?;
        if ev.id.is_empty() {
            ev.id = uuid::Uuid::new_v4().to_string();
        }
        self.conn.execute(
            "INSERT INTO events (id, title, starts_at, ends_at, all_day, color, note)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET title=excluded.title, starts_at=excluded.starts_at,
               ends_at=excluded.ends_at, all_day=excluded.all_day, color=excluded.color, note=excluded.note,
               updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')",
            params![ev.id, ev.title.trim(), ev.starts_at, ev.ends_at, ev.all_day as i64, ev.color, ev.note],
        )?;
        ev.title = ev.title.trim().to_string();
        Ok(ev)
    }

    fn delete(&mut self, id: &str) -> Result<bool, CalendarError> {
        let existed: Option<String> = self
            .conn
            .query_row("SELECT id FROM events WHERE id = ?1", params![id], |r| r.get(0))
            .optional()?;
        self.conn.execute("DELETE FROM events WHERE id = ?1", params![id])?;
        Ok(existed.is_some())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(title: &str, start: &str) -> CalendarEvent {
        CalendarEvent { id: String::new(), title: title.into(), starts_at: start.into(), ends_at: start.into(), all_day: false, color: "".into(), note: "".into() }
    }

    #[test]
    fn crud_roundtrip() {
        let mut s = SqliteStore::in_memory().unwrap();
        let a = s.upsert(ev("회의", "2026-09-14T10:00")).unwrap();
        s.upsert(ev("점심", "2026-09-15T12:00")).unwrap();
        assert!(!a.id.is_empty());

        let day = s.list("2026-09-14", "2026-09-15").unwrap();
        assert_eq!(day.len(), 1);
        assert_eq!(day[0].title, "회의");

        let mut edited = a.clone();
        edited.title = "회의(변경)".into();
        s.upsert(edited).unwrap();
        assert_eq!(s.list("2026-09-14", "2026-09-15").unwrap()[0].title, "회의(변경)");

        assert!(s.delete(&a.id).unwrap());
        assert!(!s.delete(&a.id).unwrap());
        assert_eq!(s.list("2026-09-01", "2026-10-01").unwrap().len(), 1);
    }

    #[test]
    fn rejects_invalid() {
        let mut s = SqliteStore::in_memory().unwrap();
        assert!(s.upsert(ev("  ", "2026-09-14T10:00")).is_err());
        let mut bad = ev("x", "2026-09-14T10:00");
        bad.ends_at = "2026-09-14T09:00".into();
        assert!(s.upsert(bad).is_err());
    }

    fn span(title: &str, start: &str, end: &str) -> CalendarEvent {
        CalendarEvent { id: String::new(), title: title.into(), starts_at: start.into(), ends_at: end.into(), all_day: true, color: "".into(), note: "".into() }
    }

    fn titles(v: Vec<CalendarEvent>) -> Vec<String> {
        let mut t: Vec<String> = v.into_iter().map(|e| e.title).collect();
        t.sort();
        t
    }

    #[test]
    fn list_returns_events_overlapping_the_range() {
        // Arrange — 12월 화면([12-01, 01-01)) 기준으로 앞·뒤·걸침·포함·밖
        let mut s = SqliteStore::in_memory().unwrap();
        s.upsert(span("앞에서 걸침", "2026-11-28", "2026-12-02")).unwrap();
        s.upsert(span("안", "2026-12-10", "2026-12-12")).unwrap();
        s.upsert(span("뒤로 걸침", "2026-12-30", "2027-01-03")).unwrap();
        s.upsert(span("전체를 덮음", "2026-11-01", "2027-02-01")).unwrap();
        s.upsert(span("전날 끝남", "2026-11-20", "2026-11-30")).unwrap();
        s.upsert(span("다음날 시작", "2027-01-01", "2027-01-02")).unwrap();
        // Act
        let got = titles(s.list("2026-12-01", "2027-01-01").unwrap());
        // Assert
        assert_eq!(got, titles(vec![
            span("앞에서 걸침", "", ""), span("안", "", ""), span("뒤로 걸침", "", ""), span("전체를 덮음", "", ""),
        ]));
    }

    #[test]
    fn list_boundaries_first_day_inclusive_last_exclusive() {
        let mut s = SqliteStore::in_memory().unwrap();
        s.upsert(span("첫날에 끝남", "2026-11-30", "2026-12-01")).unwrap();
        s.upsert(span("마지막 날 시작", "2026-12-31", "2026-12-31")).unwrap();
        let mut timed = ev("시간 일정 첫날", "2026-12-01T00:00");
        timed.ends_at = "2026-12-01T01:00".into();
        s.upsert(timed).unwrap();
        assert_eq!(s.list("2026-12-01", "2027-01-01").unwrap().len(), 3);
        assert_eq!(s.list("2026-12-02", "2026-12-31").unwrap().len(), 0);
    }

    #[test]
    fn same_day_start_and_end_is_allowed() {
        let mut s = SqliteStore::in_memory().unwrap();
        assert!(s.upsert(span("하루", "2026-12-11", "2026-12-11")).is_ok());
        assert!(s.upsert(ev("순간", "2026-12-11T09:00")).is_ok());
    }

    #[test]
    fn rejects_end_before_start_and_malformed_dates() {
        let mut s = SqliteStore::in_memory().unwrap();
        let e = s.upsert(span("거꾸로", "2026-12-15", "2026-12-11")).unwrap_err().to_string();
        assert!(e.contains("종료가 시작보다"), "{e}");
        // 종일인데 시각이 붙어 있거나, 시간 일정인데 날짜만 있으면 문자열 비교가 어긋난다
        assert!(s.upsert(span("섞임", "2026-12-11T09:00", "2026-12-12")).is_err());
        assert!(s.upsert(ev("날짜만", "2026-12-11")).is_err());
        assert!(s.upsert(span("없는 날", "2026-02-30", "2026-03-01")).is_err());
    }

    #[test]
    fn delete_then_upsert_with_same_id_restores_the_event() {
        // 되돌리기는 지운 일정을 같은 id 로 다시 넣는다
        let mut s = SqliteStore::in_memory().unwrap();
        let saved = s.upsert(span("여행", "2026-12-11", "2026-12-15")).unwrap();
        s.delete(&saved.id).unwrap();
        let back = s.upsert(saved.clone()).unwrap();
        assert_eq!(back.id, saved.id);
        assert_eq!(s.list("2026-12-14", "2026-12-15").unwrap(), vec![saved]);
    }
}
