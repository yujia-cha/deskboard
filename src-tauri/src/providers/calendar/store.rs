//! 일정 저장소. `CalendarSource` 트레이트 뒤에 SQLite 구현을 둔다 (추후 Google Calendar 등 추가 가능).

use super::recur::{occurrence_dates, Repeat};
use chrono::{Duration, NaiveDate};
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
    /// 반복 규칙 — `""`(없음) | `daily` | `weekly` | `monthly` | `yearly` (`recur.rs`).
    #[serde(default)]
    pub repeat: String,
    /// 반복이 끝나는 날(그날 시작하는 회차까지, `yyyy-MM-dd`). 비어 있으면 끝없이.
    #[serde(default)]
    pub repeat_until: String,
    /// 시작 몇 분 전에 알릴지. -1 = 알리지 않음. 종일 일정은 그날 오전 9시를 시작으로 본다.
    #[serde(default = "no_remind")]
    pub remind_min: i64,
    /// 반복에서 **빠진 회차**의 시작일들(`yyyy-MM-dd`, 쉼표로 구분). "이 일정만" 고치거나 지운 회차다 —
    /// 고친 회차는 반복 없는 일정으로 따로 저장된다(`detach`).
    #[serde(default)]
    pub repeat_except: String,
    /// "이 일정만" 으로 떼어 낸 회차라면 원본 반복 일정의 id. 원본을 지우면 함께 지운다
    /// (구글 캘린더와 같다 — 남겨 두면 지운 반복의 한 회차만 덩그러니 남는다).
    #[serde(default)]
    pub detached_from: String,
    /// 조회 결과에서만 채운다 — 반복 회차일 때 **원본**의 시작·종료.
    /// 회차를 고치면 시리즈 전체를 고치므로 편집기는 이 값을 연다. 저장할 때는 무시한다.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub series_starts_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub series_ends_at: Option<String>,
}

fn no_remind() -> i64 {
    -1
}

impl Default for CalendarEvent {
    fn default() -> Self {
        Self {
            id: String::new(), title: String::new(), starts_at: String::new(), ends_at: String::new(),
            all_day: false, color: String::new(), note: String::new(),
            repeat: String::new(), repeat_until: String::new(), remind_min: -1, repeat_except: String::new(),
            detached_from: String::new(),
            series_starts_at: None, series_ends_at: None,
        }
    }
}

/// 알림은 일주일 전까지만 받는다 — 그 너머는 오타일 가능성이 크다.
pub const MAX_REMIND_MIN: i64 = 7 * 24 * 60;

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
    /// 지운 일정들을 돌려준다(되돌리기용) — 반복 원본이면 거기서 떼어 낸 회차도 함께 지운다.
    /// 없는 id 면 빈 목록.
    fn delete(&mut self, id: &str) -> Result<Vec<CalendarEvent>, CalendarError>;
    /// 반복 회차 하나를 떼어 낸다 — `series`(빠진 회차를 더한 원본)와 `single`(그 회차의 새 값)을
    /// **한 트랜잭션으로** 저장한다. 둘 중 하나만 들어가면 회차가 둘로 보이거나 사라진다.
    fn detach(&mut self, series: CalendarEvent, single: CalendarEvent) -> Result<CalendarEvent, CalendarError>;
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
        add_column_if_missing(&conn, "repeat", "TEXT NOT NULL DEFAULT ''")?;
        add_column_if_missing(&conn, "repeat_until", "TEXT NOT NULL DEFAULT ''")?;
        add_column_if_missing(&conn, "remind_min", "INTEGER NOT NULL DEFAULT -1")?;
        add_column_if_missing(&conn, "repeat_except", "TEXT NOT NULL DEFAULT ''")?;
        add_column_if_missing(&conn, "detached_from", "TEXT NOT NULL DEFAULT ''")?;
        Ok(Self { conn })
    }
}

/// 열을 **더하기만** 한다 — 옛 버전은 이 열들을 모른 채 그대로 열고(SELECT 가 열 이름을 집는다),
/// 옛 버전이 고친 일정도 이 열들은 건드리지 않는다(UPSERT 가 아는 열만 갱신). 롤백해도 데이터가 남는다.
fn add_column_if_missing(conn: &Connection, name: &str, decl: &str) -> Result<(), CalendarError> {
    let exists: bool = conn
        .prepare("SELECT 1 FROM pragma_table_info('events') WHERE name = ?1")?
        .exists(params![name])?;
    if !exists {
        conn.execute_batch(&format!("ALTER TABLE events ADD COLUMN {name} {decl};"))?;
    }
    Ok(())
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
    Repeat::parse(&ev.repeat).map_err(CalendarError::Invalid)?;
    if !ev.repeat_until.is_empty() {
        let until = NaiveDate::parse_from_str(&ev.repeat_until, "%Y-%m-%d")
            .map_err(|_| CalendarError::Invalid(format!("반복 종료일 형식이 잘못됐습니다: {}", ev.repeat_until)))?;
        if until < start.date() {
            return Err(CalendarError::Invalid("반복 종료일이 시작보다 빠를 수 없어요".into()));
        }
    }
    for d in except_dates(&ev.repeat_except) {
        NaiveDate::parse_from_str(d, "%Y-%m-%d")
            .map_err(|_| CalendarError::Invalid(format!("빠진 회차 날짜 형식이 잘못됐습니다: {d}")))?;
    }
    if ev.remind_min < -1 || ev.remind_min > MAX_REMIND_MIN {
        return Err(CalendarError::Invalid("알림 시각이 범위를 벗어났습니다".into()));
    }
    Ok(())
}

fn except_dates(s: &str) -> impl Iterator<Item = &str> {
    s.split(',').map(str::trim).filter(|d| !d.is_empty())
}

const COLS: &str = "id, title, starts_at, ends_at, all_day, color, note, repeat, repeat_until, remind_min, repeat_except, detached_from";

fn row(r: &rusqlite::Row) -> rusqlite::Result<CalendarEvent> {
    Ok(CalendarEvent {
        id: r.get(0)?, title: r.get(1)?, starts_at: r.get(2)?, ends_at: r.get(3)?,
        all_day: r.get::<_, i64>(4)? != 0, color: r.get(5)?, note: r.get(6)?,
        repeat: r.get(7)?, repeat_until: r.get(8)?, remind_min: r.get(9)?, repeat_except: r.get(10)?, detached_from: r.get(11)?,
        series_starts_at: None, series_ends_at: None,
    })
}

fn day(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s.get(..10)?, "%Y-%m-%d").ok()
}

/// 반복 일정 하나를 `[from, to)` 와 겹치는 회차들로 펼친다. 날짜만 옮기고 시각은 그대로 둔다.
pub fn expand(ev: &CalendarEvent, from: &str, to: &str) -> Vec<CalendarEvent> {
    let (Ok(Some(rep)), Some(start), Some(end), Some(from_d), Some(to_d)) =
        (Repeat::parse(&ev.repeat), day(&ev.starts_at), day(&ev.ends_at), day(from), day(to))
    else {
        return vec![];
    };
    let until = day(&ev.repeat_until);
    let span = (end - start).num_days();
    let skip: Vec<NaiveDate> = except_dates(&ev.repeat_except).filter_map(day).collect();
    occurrence_dates(start, span, rep, until, from_d, to_d)
        .into_iter()
        .filter(|d| !skip.contains(d))
        .map(|d| {
            let shift = Duration::days((d - start).num_days());
            let moved = |s: &str| format!("{}{}", (day(s).unwrap() + shift).format("%Y-%m-%d"), &s[10..]);
            CalendarEvent {
                starts_at: moved(&ev.starts_at),
                ends_at: moved(&ev.ends_at),
                series_starts_at: Some(ev.starts_at.clone()),
                series_ends_at: Some(ev.ends_at.clone()),
                ..ev.clone()
            }
        })
        .collect()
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
        // 반복 없는 일정은 겹침 조회 그대로, 반복 일정은 시작이 화면 끝보다 앞인 것을 모두 가져와 펼친다.
        let mut st = self.conn.prepare(&format!(
            "SELECT {COLS} FROM events
             WHERE starts_at < ?2 AND (repeat != '' OR ends_at >= ?1)"
        ))?;
        let rows = st.query_map(params![from, to], row)?.collect::<Result<Vec<_>, _>>()?;
        let mut out = Vec::with_capacity(rows.len());
        for ev in rows {
            if ev.repeat.is_empty() {
                out.push(ev);
            } else {
                out.extend(expand(&ev, from, to));
            }
        }
        out.sort_by(|a, b| b.all_day.cmp(&a.all_day).then_with(|| a.starts_at.cmp(&b.starts_at)));
        Ok(out)
    }

    fn upsert(&mut self, mut ev: CalendarEvent) -> Result<CalendarEvent, CalendarError> {
        validate(&ev)?;
        if ev.id.is_empty() {
            ev.id = uuid::Uuid::new_v4().to_string();
        }
        self.conn.execute(
            "INSERT INTO events (id, title, starts_at, ends_at, all_day, color, note, repeat, repeat_until, remind_min, repeat_except, detached_from)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(id) DO UPDATE SET title=excluded.title, starts_at=excluded.starts_at,
               ends_at=excluded.ends_at, all_day=excluded.all_day, color=excluded.color, note=excluded.note,
               repeat=excluded.repeat, repeat_until=excluded.repeat_until, remind_min=excluded.remind_min,
               repeat_except=excluded.repeat_except, detached_from=excluded.detached_from, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')",
            params![ev.id, ev.title.trim(), ev.starts_at, ev.ends_at, ev.all_day as i64, ev.color, ev.note,
                    ev.repeat, ev.repeat_until, ev.remind_min, ev.repeat_except, ev.detached_from],
        )?;
        ev.title = ev.title.trim().to_string();
        ev.series_starts_at = None;
        ev.series_ends_at = None;
        Ok(ev)
    }

    fn delete(&mut self, id: &str) -> Result<Vec<CalendarEvent>, CalendarError> {
        const WHERE: &str = "WHERE id = ?1 OR (detached_from = ?1 AND ?1 != '')";
        let tx = self.conn.transaction()?;
        let mut removed = tx
            .prepare(&format!("SELECT {COLS} FROM events {WHERE}"))?
            .query_map(params![id], row)?
            .collect::<Result<Vec<_>, _>>()?;
        tx.execute(&format!("DELETE FROM events {WHERE}"), params![id])?;
        tx.commit()?;
        // 원본이 먼저 오게 — 되돌릴 때 이 순서로 다시 넣는다
        removed.sort_by_key(|e| e.id != id);
        Ok(removed)
    }

    fn detach(&mut self, series: CalendarEvent, single: CalendarEvent) -> Result<CalendarEvent, CalendarError> {
        if series.id.is_empty() || series.repeat.is_empty() {
            return Err(CalendarError::Invalid("반복 일정이 아닙니다".into()));
        }
        if !single.repeat.is_empty() {
            return Err(CalendarError::Invalid("떼어 낸 회차는 반복할 수 없습니다".into()));
        }
        // 검사를 먼저 끝낸다 — 트랜잭션 안에서 실패하면 되돌리면 되지만, 대부분의 실패는 여기서 걸린다.
        validate(&series)?;
        validate(&single)?;
        // 원본을 지우면 함께 지워지도록 이어 둔다 (프론트가 보낸 값은 믿지 않는다)
        let single = CalendarEvent { detached_from: series.id.clone(), ..single };
        self.conn.execute_batch("BEGIN")?;
        let res = self.upsert(series).and_then(|_| self.upsert(single));
        match res {
            Ok(saved) => {
                self.conn.execute_batch("COMMIT")?;
                Ok(saved)
            }
            Err(e) => {
                let _ = self.conn.execute_batch("ROLLBACK");
                Err(e)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(title: &str, start: &str) -> CalendarEvent {
        CalendarEvent { title: title.into(), starts_at: start.into(), ends_at: start.into(), ..Default::default() }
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

        assert_eq!(s.delete(&a.id).unwrap().len(), 1);
        assert!(s.delete(&a.id).unwrap().is_empty());
        assert_eq!(s.list("2026-09-01", "2026-10-01").unwrap().len(), 1);
    }

    fn weekly_meeting(start: &str) -> CalendarEvent {
        CalendarEvent { repeat: "weekly".into(), ..ev("주간 회의", start) }
    }

    #[test]
    fn except_skips_that_occurrence_only() {
        // Arrange
        let mut s = SqliteStore::in_memory().unwrap();
        let mut w = s.upsert(weekly_meeting("2026-12-01T10:00")).unwrap();
        w.repeat_except = "2026-12-08".into();
        s.upsert(w).unwrap();
        // Act
        let got: Vec<String> = s.list("2026-12-01", "2026-12-23").unwrap().into_iter().map(|e| e.starts_at).collect();
        // Assert
        assert_eq!(got, ["2026-12-01T10:00", "2026-12-15T10:00", "2026-12-22T10:00"]);
    }

    #[test]
    fn detach_saves_both_or_nothing() {
        // Arrange
        let mut s = SqliteStore::in_memory().unwrap();
        let w = s.upsert(weekly_meeting("2026-12-01T10:00")).unwrap();
        let series = CalendarEvent { repeat_except: "2026-12-08".into(), ..w.clone() };
        let single = CalendarEvent { id: String::new(), repeat: String::new(), title: "옮긴 회의".into(),
            starts_at: "2026-12-09T15:00".into(), ends_at: "2026-12-09T16:00".into(), ..w.clone() };
        // Act
        let saved = s.detach(series.clone(), single).unwrap();
        // Assert
        assert!(!saved.id.is_empty() && saved.id != w.id);
        let titles: Vec<(String, String)> = s.list("2026-12-07", "2026-12-14").unwrap().into_iter().map(|e| (e.title, e.starts_at)).collect();
        assert_eq!(titles, [("옮긴 회의".to_string(), "2026-12-09T15:00".to_string())]);

        // 잘못된 단일 값이면 원본도 바뀌지 않는다
        let bad = CalendarEvent { id: String::new(), repeat: String::new(), title: " ".into(), ..w.clone() };
        let series2 = CalendarEvent { repeat_except: "2026-12-08,2026-12-15".into(), ..w.clone() };
        assert!(s.detach(series2, bad).is_err());
        assert_eq!(s.list("2026-12-14", "2026-12-16").unwrap().len(), 1);
    }

    #[test]
    fn detach_rejects_non_series_and_repeating_single() {
        let mut s = SqliteStore::in_memory().unwrap();
        let one = s.upsert(ev("한 번", "2026-12-01T10:00")).unwrap();
        assert!(s.detach(one.clone(), ev("x", "2026-12-02T10:00")).is_err());
        let w = s.upsert(weekly_meeting("2026-12-01T10:00")).unwrap();
        assert!(s.detach(w.clone(), weekly_meeting("2026-12-02T10:00")).is_err());
    }

    #[test]
    fn rejects_bad_except_date() {
        let mut s = SqliteStore::in_memory().unwrap();
        let bad = CalendarEvent { repeat_except: "2026-12-1x".into(), ..weekly_meeting("2026-12-01T10:00") };
        assert!(s.upsert(bad).is_err());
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
        CalendarEvent { title: title.into(), starts_at: start.into(), ends_at: end.into(), all_day: true, ..Default::default() }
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

    #[test]
    fn deleting_a_series_also_deletes_its_detached_occurrences_and_returns_them() {
        // Arrange: 매주 반복 + 12/11 회차만 바꿔 떼어 냄 + 상관없는 일정
        let mut s = SqliteStore::in_memory().unwrap();
        let series = s.upsert(CalendarEvent { repeat: "weekly".into(), ..span("회의", "2026-12-04", "2026-12-04") }).unwrap();
        let excepted = CalendarEvent { repeat_except: "2026-12-11".into(), ..series.clone() };
        let single = s.detach(excepted, span("회의(변경)", "2026-12-11", "2026-12-11")).unwrap();
        s.upsert(span("다른 일", "2026-12-11", "2026-12-11")).unwrap();
        assert_eq!(single.detached_from, series.id);
        // Act
        let removed = s.delete(&series.id).unwrap();
        // Assert: 원본이 먼저, 떼어 낸 회차가 뒤에. 상관없는 일정은 남는다
        assert_eq!(removed.iter().map(|e| e.title.as_str()).collect::<Vec<_>>(), ["회의", "회의(변경)"]);
        let left = s.list("2026-12-01", "2027-01-01").unwrap();
        assert_eq!(left.iter().map(|e| e.title.as_str()).collect::<Vec<_>>(), ["다른 일"]);
        // 되돌리기 = 돌려받은 것을 그대로 다시 넣는다
        for e in removed { s.upsert(e).unwrap(); }
        assert_eq!(s.list("2026-12-11", "2026-12-12").unwrap().len(), 2, "떼어 낸 회차와 다른 일 (원본 12/11 회차는 빠져 있다)");
    }

    #[test]
    fn deleting_a_detached_occurrence_leaves_the_series() {
        let mut s = SqliteStore::in_memory().unwrap();
        let series = s.upsert(CalendarEvent { repeat: "weekly".into(), ..span("회의", "2026-12-04", "2026-12-04") }).unwrap();
        let excepted = CalendarEvent { repeat_except: "2026-12-11".into(), ..series.clone() };
        let single = s.detach(excepted, span("회의(변경)", "2026-12-11", "2026-12-11")).unwrap();
        assert_eq!(s.delete(&single.id).unwrap().len(), 1);
        assert_eq!(s.list("2026-12-18", "2026-12-19").unwrap().len(), 1, "원본 반복은 그대로");
    }

    #[test]
    fn deleting_with_an_empty_id_removes_nothing() {
        // 빈 id 가 detached_from = '' 인 모든 일정과 맞아떨어지면 안 된다
        let mut s = SqliteStore::in_memory().unwrap();
        s.upsert(span("a", "2026-12-11", "2026-12-11")).unwrap();
        assert!(s.delete("").unwrap().is_empty());
        assert_eq!(s.list("2026-12-01", "2027-01-01").unwrap().len(), 1);
    }

    fn weekly(title: &str, start: &str, end: &str) -> CalendarEvent {
        CalendarEvent { repeat: "weekly".into(), ..span(title, start, end) }
    }

    #[test]
    fn recurring_events_are_expanded_into_the_range() {
        // Arrange: 11월에 시작한 매주 금~일
        let mut s = SqliteStore::in_memory().unwrap();
        let saved = s.upsert(weekly("주말", "2026-11-27", "2026-11-29")).unwrap();
        // Act
        let got = s.list("2026-12-01", "2026-12-15").unwrap();
        // Assert: 12/4~6, 12/11~13 두 회차, 원본 날짜를 함께 싣는다
        let dates: Vec<_> = got.iter().map(|e| (e.starts_at.as_str(), e.ends_at.as_str())).collect();
        assert_eq!(dates, [("2026-12-04", "2026-12-06"), ("2026-12-11", "2026-12-13")]);
        assert!(got.iter().all(|e| e.id == saved.id && e.series_starts_at.as_deref() == Some("2026-11-27")));
    }

    #[test]
    fn recurring_timed_event_keeps_its_time_of_day() {
        let mut s = SqliteStore::in_memory().unwrap();
        let mut e = ev("스탠드업", "2026-12-01T09:30");
        e.ends_at = "2026-12-01T09:45".into();
        e.repeat = "daily".into();
        e.repeat_until = "2026-12-03".into();
        s.upsert(e).unwrap();
        let got: Vec<_> = s.list("2026-12-01", "2026-12-10").unwrap().into_iter().map(|e| e.starts_at).collect();
        assert_eq!(got, ["2026-12-01T09:30", "2026-12-02T09:30", "2026-12-03T09:30"]);
    }

    #[test]
    fn rejects_bad_repeat_and_reminder_values() {
        let mut s = SqliteStore::in_memory().unwrap();
        assert!(s.upsert(CalendarEvent { repeat: "hourly".into(), ..span("x", "2026-12-01", "2026-12-01") }).is_err());
        assert!(s.upsert(CalendarEvent { repeat_until: "2026-11-30".into(), ..weekly("x", "2026-12-01", "2026-12-01") }).is_err());
        assert!(s.upsert(CalendarEvent { remind_min: -2, ..span("x", "2026-12-01", "2026-12-01") }).is_err());
        assert!(s.upsert(CalendarEvent { remind_min: MAX_REMIND_MIN + 1, ..span("x", "2026-12-01", "2026-12-01") }).is_err());
        assert!(s.upsert(CalendarEvent { remind_min: MAX_REMIND_MIN, ..span("x", "2026-12-01", "2026-12-01") }).is_ok());
    }

    #[test]
    fn opens_a_database_made_by_an_older_version() {
        // Arrange: 반복·알림 열이 없던 옛 스키마
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("calendar.sqlite");
        {
            let c = Connection::open(&path).unwrap();
            c.execute_batch("CREATE TABLE events (id TEXT PRIMARY KEY, title TEXT NOT NULL, starts_at TEXT NOT NULL,
                ends_at TEXT NOT NULL, all_day INTEGER NOT NULL DEFAULT 0, color TEXT NOT NULL DEFAULT '',
                note TEXT NOT NULL DEFAULT '', created_at TEXT, updated_at TEXT);
                INSERT INTO events (id, title, starts_at, ends_at, all_day) VALUES ('a', '옛 일정', '2026-12-01', '2026-12-01', 1);").unwrap();
        }
        // Act
        let s = SqliteStore::open(&path).unwrap();
        let got = s.list("2026-12-01", "2026-12-02").unwrap();
        // Assert: 열이 더해지고 값은 기본값
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].repeat.as_str(), got[0].remind_min), ("", -1));
        // 두 번 열어도 열을 다시 더하려 하지 않는다
        drop(s);
        assert!(SqliteStore::open(&path).is_ok());
    }

    #[test]
    fn saving_ignores_occurrence_only_fields() {
        let mut s = SqliteStore::in_memory().unwrap();
        let saved = s
            .upsert(CalendarEvent { series_starts_at: Some("x".into()), ..span("a", "2026-12-01", "2026-12-01") })
            .unwrap();
        assert_eq!(saved.series_starts_at, None);
    }
}
