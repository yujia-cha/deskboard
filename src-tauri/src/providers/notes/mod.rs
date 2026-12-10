//! 메모·할 일. SQLite 저장소 + 커맨드. 변경 시 `notes://changed` 이벤트.

mod store;

use super::Provider;
use std::sync::Mutex;
use std::path::Path;
use store::{Archive, Note, NotesSource, SqliteStore};
use tauri::{AppHandle, Emitter, Manager, State};

pub struct NotesState(pub Mutex<Box<dyn NotesSource>>);

pub struct NotesProvider;

impl Provider for NotesProvider {
    fn id(&self) -> &'static str {
        "notes"
    }

    fn start(&self, app: AppHandle) {
        let path = super::data_dir(&app).join("notes.sqlite");
        let store: Box<dyn NotesSource> = match SqliteStore::open(&path) {
            Ok(s) => Box::new(s),
            Err(e) => {
                log::error!("notes: cannot open {} ({e}); falling back to in-memory", path.display());
                Box::new(SqliteStore::in_memory().expect("in-memory sqlite"))
            }
        };
        app.manage(NotesState(Mutex::new(store)));
    }
}

fn lock<'a>(
    state: &'a State<'_, NotesState>,
) -> Result<std::sync::MutexGuard<'a, Box<dyn NotesSource>>, String> {
    state.0.lock().map_err(|_| "메모 저장소를 열 수 없습니다".to_string())
}

#[tauri::command]
pub fn notes_list(state: State<'_, NotesState>, instance_id: String) -> Result<Vec<Note>, String> {
    lock(&state)?.list(&instance_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn notes_upsert(app: AppHandle, state: State<'_, NotesState>, note: Note) -> Result<Note, String> {
    let saved = lock(&state)?.upsert(note).map_err(|e| e.to_string())?;
    let _ = app.emit("notes://changed", ());
    Ok(saved)
}

#[tauri::command]
pub fn notes_delete(app: AppHandle, state: State<'_, NotesState>, id: String) -> Result<bool, String> {
    let ok = lock(&state)?.delete(&id).map_err(|e| e.to_string())?;
    let _ = app.emit("notes://changed", ());
    Ok(ok)
}

#[tauri::command]
pub fn notes_clear_done(
    app: AppHandle,
    state: State<'_, NotesState>,
    instance_id: String,
) -> Result<usize, String> {
    let n = lock(&state)?.clear_done(&instance_id).map_err(|e| e.to_string())?;
    let _ = app.emit("notes://changed", ());
    Ok(n)
}

#[tauri::command]
pub fn notes_reorder(
    app: AppHandle,
    state: State<'_, NotesState>,
    ids: Vec<String>,
) -> Result<(), String> {
    lock(&state)?.reorder(&ids).map_err(|e| e.to_string())?;
    let _ = app.emit("notes://changed", ());
    Ok(())
}

// --- 보관함 · 내보내기 (메모 위젯을 지울 때) ---

#[tauri::command]
pub fn notes_archive(
    app: AppHandle,
    state: State<'_, NotesState>,
    instance_id: String,
    title: String,
) -> Result<Option<Archive>, String> {
    let a = lock(&state)?.archive(&instance_id, &title).map_err(|e| e.to_string())?;
    let _ = app.emit("notes://changed", ());
    Ok(a)
}

#[tauri::command]
pub fn notes_archives(state: State<'_, NotesState>) -> Result<Vec<Archive>, String> {
    lock(&state)?.archives().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn notes_restore_archive(
    app: AppHandle,
    state: State<'_, NotesState>,
    archive_id: String,
    instance_id: String,
) -> Result<usize, String> {
    let n = lock(&state)?.restore(&archive_id, &instance_id).map_err(|e| e.to_string())?;
    let _ = app.emit("notes://changed", ());
    Ok(n)
}

/// 이 위젯이 보관해 둔 것을 되찾는다. 지운 뒤 "되돌리기" 로 같은 id 의 위젯이 돌아오면
/// 위젯이 이것을 부른다 — 보관은 지우는 순간 이미 끝났기 때문이다.
#[tauri::command]
pub fn notes_reclaim(app: AppHandle, state: State<'_, NotesState>, instance_id: String) -> Result<usize, String> {
    let n = lock(&state)?.reclaim(&instance_id).map_err(|e| e.to_string())?;
    if n > 0 {
        let _ = app.emit("notes://changed", ());
    }
    Ok(n)
}

#[tauri::command]
pub fn notes_delete_archive(app: AppHandle, state: State<'_, NotesState>, archive_id: String) -> Result<bool, String> {
    let ok = lock(&state)?.delete_archive(&archive_id).map_err(|e| e.to_string())?;
    let _ = app.emit("notes://changed", ());
    Ok(ok)
}

#[tauri::command]
pub fn notes_purge(app: AppHandle, state: State<'_, NotesState>, instance_id: String) -> Result<usize, String> {
    let n = lock(&state)?.purge(&instance_id).map_err(|e| e.to_string())?;
    let _ = app.emit("notes://changed", ());
    Ok(n)
}

/// 프론트가 만든 Markdown 을 사용자가 저장 창에서 고른 곳에 쓴다.
///
/// 경로는 저장 창이 정하지만 커맨드는 누구나 부를 수 있으므로 여기서도 막는다:
/// `.md` 파일만, 이미 있는 폴더 안에만 (폴더를 지어 내지 않는다).
#[tauri::command]
pub async fn notes_export_md(path: String, content: String) -> Result<(), String> {
    let p = Path::new(&path);
    check_export_path(p, &|d: &Path| d.is_dir())?;
    tauri::async_runtime::spawn_blocking({
        let p = p.to_path_buf();
        move || std::fs::write(&p, content.as_bytes())
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("파일을 쓰지 못했습니다: {e}"))
}

fn check_export_path(p: &Path, is_dir: &dyn Fn(&Path) -> bool) -> Result<(), String> {
    let ext_ok = p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("md"));
    if !p.is_absolute() || !ext_ok {
        return Err(".md 파일로만 내보낼 수 있습니다".into());
    }
    if is_dir(p) {
        return Err("같은 이름의 폴더가 있습니다".into());
    }
    match p.parent() {
        Some(parent) if is_dir(parent) => Ok(()),
        _ => Err("저장할 폴더를 찾을 수 없습니다".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    const ROOT: &str = "C:\\docs";
    #[cfg(not(windows))]
    const ROOT: &str = "/docs";

    fn only(dirs: Vec<std::path::PathBuf>) -> impl Fn(&Path) -> bool {
        move |p: &Path| dirs.iter().any(|d| d == p)
    }
    fn root() -> std::path::PathBuf {
        Path::new(ROOT).to_path_buf()
    }
    fn at(name: &str) -> std::path::PathBuf {
        Path::new(ROOT).join(name)
    }

    #[test]
    fn exports_a_markdown_file_into_an_existing_folder() {
        assert!(check_export_path(&at("장보기.md"), &only(vec![root()])).is_ok());
        assert!(check_export_path(&at("upper.MD"), &only(vec![root()])).is_ok());
    }

    #[test]
    fn refuses_other_extensions_and_relative_paths() {
        assert!(check_export_path(&at("evil.exe"), &only(vec![root()])).is_err());
        assert!(check_export_path(&at("no-ext"), &only(vec![root()])).is_err());
        assert!(check_export_path(Path::new("relative.md"), &|_| true).is_err());
    }

    #[test]
    fn refuses_a_missing_parent_or_a_folder_named_like_the_file() {
        assert!(check_export_path(&at("gone").join("a.md"), &only(vec![root()])).is_err());
        assert!(check_export_path(&at("dir.md"), &only(vec![root(), at("dir.md")])).is_err());
    }
}
