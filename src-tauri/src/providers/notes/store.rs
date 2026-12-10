//! 메모·할 일 저장소. `NotesSource` 트레이트 뒤에 SQLite 구현을 둔다.
//!
//! 목록은 위젯 인스턴스마다 독립이다 — 같은 위젯을 여러 개 띄워 "업무 / 장보기" 처럼 나눠 쓴다.

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Note {
    /// 비어 있으면 upsert 시 새 id 발급
    #[serde(default)]
    pub id: String,
    /// 어느 위젯 인스턴스의 목록인지
    pub instance_id: String,
    pub text: String,
    #[serde(default)]
    pub done: bool,
    /// 목록 안 정렬 순서 (작을수록 위)
    #[serde(default)]
    pub ord: i64,
}

/// 보관함의 목록 하나 (메모 위젯을 지울 때 "보관하고 삭제" 로 남긴 것).
///
/// 항목은 `notes` 테이블에 그대로 두고 `instance_id` 만 `archive:<id>` 로 바꿔 옮긴다 —
/// 표를 따로 두지 않으므로 불러오기는 다시 `instance_id` 를 바꾸는 것뿐이다. 옛 버전은
/// `archives` 테이블을 모르고, 어떤 위젯의 것도 아닌 행은 보지 않으므로 그대로 열린다.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Archive {
    pub id: String,
    pub title: String,
    /// 보관한 시각 (UTC, RFC 3339)
    pub archived_at: String,
    pub count: i64,
    pub done: i64,
}

#[derive(Debug, thiserror::Error)]
pub enum NotesError {
    #[error("db: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("{0}")]
    Invalid(String),
}

pub trait NotesSource: Send {
    fn list(&self, instance_id: &str) -> Result<Vec<Note>, NotesError>;
    fn upsert(&mut self, note: Note) -> Result<Note, NotesError>;
    fn delete(&mut self, id: &str) -> Result<bool, NotesError>;
    /// 완료된 항목을 한 번에 비운다.
    fn clear_done(&mut self, instance_id: &str) -> Result<usize, NotesError>;
    /// `ids` 순서대로 정렬 번호를 다시 매긴다.
    fn reorder(&mut self, ids: &[String]) -> Result<(), NotesError>;

    /// 목록을 통째로 보관함으로 옮긴다. 빈 목록이면 `None` — 빈 보관본을 만들지 않는다.
    fn archive(&mut self, instance_id: &str, title: &str) -> Result<Option<Archive>, NotesError>;
    /// 보관본 목록 (최근 것부터).
    fn archives(&self) -> Result<Vec<Archive>, NotesError>;
    /// 보관본을 위젯 목록 **뒤에** 이어 붙이고 보관본은 없앤다. 옮긴 항목 수.
    fn restore(&mut self, archive_id: &str, instance_id: &str) -> Result<usize, NotesError>;
    /// 이 위젯에서 보관한 것을 되찾는다 — "되돌리기" 로 같은 id 의 위젯이 돌아왔을 때.
    fn reclaim(&mut self, instance_id: &str) -> Result<usize, NotesError>;
    /// 보관본을 항목째 지운다.
    fn delete_archive(&mut self, archive_id: &str) -> Result<bool, NotesError>;
    /// 위젯 목록을 통째로 지운다 ("그냥 삭제" 의 되돌리기 기회가 지난 뒤).
    fn purge(&mut self, instance_id: &str) -> Result<usize, NotesError>;
}

/// 보관본 항목이 머무는 `instance_id`. 위젯 id(uuid)와 겹칠 수 없게 접두사를 둔다.
fn archive_key(archive_id: &str) -> String {
    format!("archive:{archive_id}")
}

/// 보관 이름. 비어 있으면 "메모 12/10" 처럼 날짜로 짓는다 — 목록에서 구분할 이름은 있어야 한다.
pub fn archive_title(title: &str, today: chrono::NaiveDate) -> String {
    let t = title.trim();
    if t.is_empty() {
        format!("메모 {}", today.format("%-m/%-d"))
    } else {
        t.chars().take(80).collect()
    }
}

pub struct SqliteStore {
    conn: Connection,
}

impl SqliteStore {
    pub fn open(path: &Path) -> Result<Self, NotesError> {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        Self::init(Connection::open(path)?)
    }

    pub fn in_memory() -> Result<Self, NotesError> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self, NotesError> {
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE IF NOT EXISTS notes (
               id TEXT PRIMARY KEY,
               instance_id TEXT NOT NULL,
               text TEXT NOT NULL,
               done INTEGER NOT NULL DEFAULT 0,
               ord INTEGER NOT NULL DEFAULT 0,
               created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
               updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
             );
             CREATE INDEX IF NOT EXISTS idx_notes_inst ON notes(instance_id, ord);
             -- 0.5.0: 보관함. 추가만 한다 — 옛 버전은 이 표를 모르고 그대로 연다.
             CREATE TABLE IF NOT EXISTS archives (
               id TEXT PRIMARY KEY,
               title TEXT NOT NULL,
               source_instance TEXT NOT NULL,
               archived_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
             );",
        )?;
        Ok(Self { conn })
    }

    /// 새 항목이 목록 맨 아래로 가도록 다음 정렬 번호를 구한다.
    fn next_ord(&self, instance_id: &str) -> Result<i64, NotesError> {
        let max: Option<i64> = self.conn.query_row(
            "SELECT MAX(ord) FROM notes WHERE instance_id = ?1",
            params![instance_id],
            |r| r.get(0),
        )?;
        Ok(max.unwrap_or(-1) + 1)
    }
}

impl NotesSource for SqliteStore {
    fn list(&self, instance_id: &str) -> Result<Vec<Note>, NotesError> {
        let mut st = self.conn.prepare(
            "SELECT id, instance_id, text, done, ord FROM notes
             WHERE instance_id = ?1 ORDER BY ord, created_at",
        )?;
        let rows = st.query_map(params![instance_id], |r| {
            Ok(Note {
                id: r.get(0)?,
                instance_id: r.get(1)?,
                text: r.get(2)?,
                done: r.get::<_, i64>(3)? != 0,
                ord: r.get(4)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    fn upsert(&mut self, mut note: Note) -> Result<Note, NotesError> {
        if note.instance_id.trim().is_empty() {
            return Err(NotesError::Invalid("어느 목록인지 알 수 없습니다".into()));
        }
        note.text = note.text.trim().to_string();
        if note.text.is_empty() {
            return Err(NotesError::Invalid("내용이 비어 있습니다".into()));
        }
        if note.id.trim().is_empty() {
            note.id = uuid::Uuid::new_v4().to_string();
            note.ord = self.next_ord(&note.instance_id)?;
        }
        self.conn.execute(
            "INSERT INTO notes (id, instance_id, text, done, ord) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET
               text = excluded.text,
               done = excluded.done,
               ord = excluded.ord,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')",
            params![note.id, note.instance_id, note.text, note.done as i64, note.ord],
        )?;
        Ok(note)
    }

    fn delete(&mut self, id: &str) -> Result<bool, NotesError> {
        Ok(self.conn.execute("DELETE FROM notes WHERE id = ?1", params![id])? > 0)
    }

    fn clear_done(&mut self, instance_id: &str) -> Result<usize, NotesError> {
        Ok(self.conn.execute(
            "DELETE FROM notes WHERE instance_id = ?1 AND done != 0",
            params![instance_id],
        )?)
    }

    fn reorder(&mut self, ids: &[String]) -> Result<(), NotesError> {
        let tx = self.conn.transaction()?;
        for (i, id) in ids.iter().enumerate() {
            tx.execute("UPDATE notes SET ord = ?1 WHERE id = ?2", params![i as i64, id])?;
        }
        tx.commit()?;
        Ok(())
    }

    fn archive(&mut self, instance_id: &str, title: &str) -> Result<Option<Archive>, NotesError> {
        if instance_id.trim().is_empty() || instance_id.starts_with("archive:") {
            return Err(NotesError::Invalid("어느 목록인지 알 수 없습니다".into()));
        }
        let tx = self.conn.transaction()?;
        let count: i64 =
            tx.query_row("SELECT COUNT(*) FROM notes WHERE instance_id = ?1", params![instance_id], |r| r.get(0))?;
        if count == 0 {
            return Ok(None);
        }
        let id = uuid::Uuid::new_v4().to_string();
        let title = archive_title(title, chrono::Local::now().date_naive());
        tx.execute(
            "INSERT INTO archives (id, title, source_instance) VALUES (?1, ?2, ?3)",
            params![id, title, instance_id],
        )?;
        tx.execute(
            "UPDATE notes SET instance_id = ?1 WHERE instance_id = ?2",
            params![archive_key(&id), instance_id],
        )?;
        tx.commit()?;
        Ok(self.archives()?.into_iter().find(|a| a.id == id))
    }

    fn archives(&self) -> Result<Vec<Archive>, NotesError> {
        let mut st = self.conn.prepare(
            "SELECT a.id, a.title, a.archived_at,
                    COUNT(n.id), COALESCE(SUM(n.done != 0), 0)
             FROM archives a LEFT JOIN notes n ON n.instance_id = 'archive:' || a.id
             GROUP BY a.id ORDER BY a.archived_at DESC, a.rowid DESC",
        )?;
        let rows = st.query_map([], |r| {
            Ok(Archive { id: r.get(0)?, title: r.get(1)?, archived_at: r.get(2)?, count: r.get(3)?, done: r.get(4)? })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    fn restore(&mut self, archive_id: &str, instance_id: &str) -> Result<usize, NotesError> {
        if instance_id.trim().is_empty() || instance_id.starts_with("archive:") {
            return Err(NotesError::Invalid("어느 목록인지 알 수 없습니다".into()));
        }
        let tx = self.conn.transaction()?;
        let exists: i64 =
            tx.query_row("SELECT COUNT(*) FROM archives WHERE id = ?1", params![archive_id], |r| r.get(0))?;
        if exists == 0 {
            return Err(NotesError::Invalid("보관된 목록을 찾을 수 없습니다".into()));
        }
        // 이미 항목이 있는 위젯에 불러오면 그 뒤로 붙인다 — 순서는 보관본 안의 순서를 지킨다.
        let base: i64 = tx.query_row(
            "SELECT COALESCE(MAX(ord), -1) + 1 FROM notes WHERE instance_id = ?1",
            params![instance_id],
            |r| r.get(0),
        )?;
        let moved = tx.execute(
            "UPDATE notes SET instance_id = ?1, ord = ord + ?2 WHERE instance_id = ?3",
            params![instance_id, base, archive_key(archive_id)],
        )?;
        tx.execute("DELETE FROM archives WHERE id = ?1", params![archive_id])?;
        tx.commit()?;
        Ok(moved)
    }

    fn reclaim(&mut self, instance_id: &str) -> Result<usize, NotesError> {
        let ids: Vec<String> = {
            let mut st = self.conn.prepare("SELECT id FROM archives WHERE source_instance = ?1 ORDER BY rowid")?;
            let rows = st.query_map(params![instance_id], |r| r.get(0))?;
            rows.collect::<Result<_, _>>()?
        };
        let mut n = 0;
        for id in ids {
            n += self.restore(&id, instance_id)?;
        }
        Ok(n)
    }

    fn delete_archive(&mut self, archive_id: &str) -> Result<bool, NotesError> {
        let tx = self.conn.transaction()?;
        tx.execute("DELETE FROM notes WHERE instance_id = ?1", params![archive_key(archive_id)])?;
        let gone = tx.execute("DELETE FROM archives WHERE id = ?1", params![archive_id])? > 0;
        tx.commit()?;
        Ok(gone)
    }

    fn purge(&mut self, instance_id: &str) -> Result<usize, NotesError> {
        // 보관본을 이 길로 지우지 못하게 한다 — 보관본은 `delete_archive` 로만.
        if instance_id.trim().is_empty() || instance_id.starts_with("archive:") {
            return Err(NotesError::Invalid("어느 목록인지 알 수 없습니다".into()));
        }
        Ok(self.conn.execute("DELETE FROM notes WHERE instance_id = ?1", params![instance_id])?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> SqliteStore {
        SqliteStore::in_memory().unwrap()
    }
    fn note(inst: &str, text: &str) -> Note {
        Note { id: String::new(), instance_id: inst.into(), text: text.into(), done: false, ord: 0 }
    }

    #[test]
    fn adds_and_lists_in_insertion_order() {
        let mut s = store();
        s.upsert(note("a", "first")).unwrap();
        s.upsert(note("a", "second")).unwrap();
        let got = s.list("a").unwrap();
        assert_eq!(got.iter().map(|n| n.text.as_str()).collect::<Vec<_>>(), ["first", "second"]);
    }

    #[test]
    fn lists_are_separate_per_widget_instance() {
        let mut s = store();
        s.upsert(note("a", "work")).unwrap();
        s.upsert(note("b", "groceries")).unwrap();
        assert_eq!(s.list("a").unwrap().len(), 1);
        assert_eq!(s.list("b").unwrap().len(), 1);
        assert_eq!(s.list("a").unwrap()[0].text, "work");
    }

    #[test]
    fn editing_keeps_the_id_and_position() {
        let mut s = store();
        s.upsert(note("a", "one")).unwrap();
        let mut second = s.upsert(note("a", "two")).unwrap();
        second.text = "TWO".into();
        second.done = true;
        s.upsert(second.clone()).unwrap();
        let got = s.list("a").unwrap();
        assert_eq!(got.len(), 2);
        assert_eq!(got[1].id, second.id);
        assert_eq!(got[1].text, "TWO");
        assert!(got[1].done);
    }

    #[test]
    fn blank_text_is_rejected_rather_than_stored() {
        let mut s = store();
        assert!(s.upsert(note("a", "   ")).is_err());
        assert!(s.upsert(note("a", "")).is_err());
        assert_eq!(s.list("a").unwrap().len(), 0);
    }

    #[test]
    fn text_is_trimmed() {
        let mut s = store();
        s.upsert(note("a", "  padded  ")).unwrap();
        assert_eq!(s.list("a").unwrap()[0].text, "padded");
    }

    #[test]
    fn a_note_without_a_list_is_rejected() {
        let mut s = store();
        assert!(s.upsert(note("", "orphan")).is_err());
    }

    #[test]
    fn delete_reports_whether_anything_went() {
        let mut s = store();
        let n = s.upsert(note("a", "bye")).unwrap();
        assert!(s.delete(&n.id).unwrap());
        assert!(!s.delete(&n.id).unwrap());
        assert_eq!(s.list("a").unwrap().len(), 0);
    }

    #[test]
    fn clear_done_only_removes_finished_items_of_that_list() {
        let mut s = store();
        let mut a1 = s.upsert(note("a", "done one")).unwrap();
        s.upsert(note("a", "still open")).unwrap();
        let mut b1 = s.upsert(note("b", "other list")).unwrap();
        a1.done = true;
        b1.done = true;
        s.upsert(a1).unwrap();
        s.upsert(b1).unwrap();

        assert_eq!(s.clear_done("a").unwrap(), 1);
        assert_eq!(s.list("a").unwrap().len(), 1);
        assert_eq!(s.list("a").unwrap()[0].text, "still open");
        // 다른 목록은 건드리지 않는다
        assert_eq!(s.list("b").unwrap().len(), 1);
    }

    #[test]
    fn reorder_puts_the_list_in_the_given_order() {
        let mut s = store();
        let a = s.upsert(note("a", "1")).unwrap();
        let b = s.upsert(note("a", "2")).unwrap();
        let c = s.upsert(note("a", "3")).unwrap();
        s.reorder(&[c.id.clone(), a.id.clone(), b.id.clone()]).unwrap();
        let got = s.list("a").unwrap();
        assert_eq!(got.iter().map(|n| n.text.as_str()).collect::<Vec<_>>(), ["3", "1", "2"]);
    }

    #[test]
    fn reordering_an_unknown_id_is_harmless() {
        let mut s = store();
        s.upsert(note("a", "only")).unwrap();
        s.reorder(&["nope".to_string()]).unwrap();
        assert_eq!(s.list("a").unwrap().len(), 1);
    }

    // --- 보관함 ---

    fn texts(s: &SqliteStore, inst: &str) -> Vec<String> {
        s.list(inst).unwrap().into_iter().map(|n| n.text).collect()
    }

    #[test]
    fn archiving_moves_the_whole_list_out_of_the_widget() {
        // Arrange
        let mut s = store();
        s.upsert(note("w", "milk")).unwrap();
        let mut eggs = s.upsert(note("w", "eggs")).unwrap();
        eggs.done = true;
        s.upsert(eggs).unwrap();
        // Act
        let a = s.archive("w", "장보기").unwrap().expect("archive");
        // Assert
        assert_eq!(s.list("w").unwrap().len(), 0);
        assert_eq!((a.title.as_str(), a.count, a.done), ("장보기", 2, 1));
        assert_eq!(s.archives().unwrap(), vec![a]);
    }

    #[test]
    fn an_empty_list_is_not_archived() {
        let mut s = store();
        assert_eq!(s.archive("w", "빈 목록").unwrap(), None);
        assert!(s.archives().unwrap().is_empty());
    }

    #[test]
    fn archiving_an_archive_or_nothing_is_rejected() {
        let mut s = store();
        assert!(s.archive("", "x").is_err());
        assert!(s.archive("archive:abc", "x").is_err());
    }

    #[test]
    fn restoring_brings_the_list_into_a_new_widget_in_the_same_order() {
        // Arrange
        let mut s = store();
        for t in ["1", "2", "3"] {
            s.upsert(note("old", t)).unwrap();
        }
        let a = s.archive("old", "업무").unwrap().unwrap();
        // Act
        let n = s.restore(&a.id, "new").unwrap();
        // Assert
        assert_eq!(n, 3);
        assert_eq!(texts(&s, "new"), ["1", "2", "3"]);
        assert!(s.archives().unwrap().is_empty(), "불러온 보관본은 보관함에서 빠진다");
    }

    #[test]
    fn restoring_into_a_list_that_has_items_appends_after_them() {
        let mut s = store();
        s.upsert(note("old", "a1")).unwrap();
        s.upsert(note("old", "a2")).unwrap();
        let a = s.archive("old", "").unwrap().unwrap();
        s.upsert(note("new", "mine")).unwrap();

        s.restore(&a.id, "new").unwrap();

        assert_eq!(texts(&s, "new"), ["mine", "a1", "a2"]);
        // 이어 붙인 뒤에 새로 더한 항목도 맨 아래로 간다
        s.upsert(note("new", "later")).unwrap();
        assert_eq!(texts(&s, "new").last().unwrap(), "later");
    }

    #[test]
    fn restoring_an_unknown_archive_is_an_error_and_changes_nothing() {
        let mut s = store();
        s.upsert(note("w", "keep")).unwrap();
        assert!(s.restore("nope", "w").is_err());
        assert!(s.restore("nope", "archive:x").is_err());
        assert_eq!(texts(&s, "w"), ["keep"]);
    }

    #[test]
    fn reclaim_returns_what_this_widget_archived_and_only_that() {
        // Arrange — 되돌리기로 같은 id 의 위젯이 돌아온 경우
        let mut s = store();
        s.upsert(note("w", "mine")).unwrap();
        s.upsert(note("other", "theirs")).unwrap();
        s.archive("w", "").unwrap();
        s.archive("other", "").unwrap();
        // Act
        let n = s.reclaim("w").unwrap();
        // Assert
        assert_eq!(n, 1);
        assert_eq!(texts(&s, "w"), ["mine"]);
        assert_eq!(s.archives().unwrap().len(), 1, "다른 위젯의 보관본은 그대로");
        assert_eq!(s.reclaim("never-archived").unwrap(), 0);
    }

    #[test]
    fn deleting_an_archive_removes_its_items_too() {
        let mut s = store();
        s.upsert(note("w", "x")).unwrap();
        let a = s.archive("w", "").unwrap().unwrap();
        assert!(s.delete_archive(&a.id).unwrap());
        assert!(!s.delete_archive(&a.id).unwrap());
        assert!(s.archives().unwrap().is_empty());
        assert_eq!(s.list(&archive_key(&a.id)).unwrap().len(), 0);
    }

    #[test]
    fn purge_clears_one_widget_but_cannot_reach_archives() {
        let mut s = store();
        s.upsert(note("w", "x")).unwrap();
        s.upsert(note("w", "y")).unwrap();
        s.upsert(note("keep", "z")).unwrap();
        s.upsert(note("arch", "saved")).unwrap();
        let a = s.archive("arch", "").unwrap().unwrap();

        assert_eq!(s.purge("w").unwrap(), 2);
        assert!(s.purge(&archive_key(&a.id)).is_err());
        assert_eq!(texts(&s, "keep"), ["z"]);
        assert_eq!(s.archives().unwrap()[0].count, 1);
    }

    #[test]
    fn archive_title_falls_back_to_the_date_and_is_capped() {
        let d = chrono::NaiveDate::from_ymd_opt(2026, 12, 10).unwrap();
        assert_eq!(archive_title("  장보기 ", d), "장보기");
        assert_eq!(archive_title("   ", d), "메모 12/10");
        assert_eq!(archive_title(&"가".repeat(200), d).chars().count(), 80);
    }

    #[test]
    fn opening_an_old_database_adds_the_archive_table_without_touching_notes() {
        // Arrange — 0.4.x 의 notes.sqlite (archives 표 없음)
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.sqlite");
        {
            let c = Connection::open(&path).unwrap();
            c.execute_batch(
                "CREATE TABLE notes (id TEXT PRIMARY KEY, instance_id TEXT NOT NULL, text TEXT NOT NULL,
                   done INTEGER NOT NULL DEFAULT 0, ord INTEGER NOT NULL DEFAULT 0,
                   created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '');
                 INSERT INTO notes (id, instance_id, text) VALUES ('1', 'w', 'old');",
            )
            .unwrap();
        }
        // Act
        let mut s = SqliteStore::open(&path).unwrap();
        // Assert
        assert_eq!(texts(&s, "w"), ["old"]);
        assert!(s.archive("w", "").unwrap().is_some());
    }

    #[test]
    fn listing_an_empty_list_is_not_an_error() {
        assert_eq!(store().list("nothing-here").unwrap().len(), 0);
    }
}
