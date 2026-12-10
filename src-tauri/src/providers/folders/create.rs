//! "새 폴더 만들기" — 폴더 위젯을 추가할 때 사용자가 아는 곳(기본 `문서\Deskboard\<이름>`)에
//! 진짜 폴더를 만든다. 판단은 순수 함수로 두고(테스트), 파일 시스템은 `exists` 로만 묻는다.

use std::path::{Path, PathBuf};

/// 이름 하나의 최대 길이. NTFS 는 255 까지 되지만 경로 전체(260)를 넘기 쉬워 넉넉히 줄인다.
const MAX_NAME: usize = 100;

/// Windows 가 파일·폴더 이름으로 받지 않는 것들을 사용자 말로 거른다.
/// 앞뒤 공백은 잘라 쓴다 — 실수로 붙은 공백 때문에 실패하게 만들지 않는다.
pub fn validate_folder_name(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err("폴더 이름을 적어 주세요".into());
    }
    if name.chars().count() > MAX_NAME {
        return Err(format!("폴더 이름은 {MAX_NAME}자까지 쓸 수 있습니다"));
    }
    if let Some(c) = name.chars().find(|c| matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control()) {
        return Err(format!("폴더 이름에 '{c}' 는 쓸 수 없습니다"));
    }
    if name.ends_with('.') {
        return Err("폴더 이름은 마침표로 끝날 수 없습니다".into());
    }
    if name == "." || name == ".." || is_reserved(name) {
        return Err(format!("'{name}' 은(는) Windows 가 예약한 이름입니다"));
    }
    Ok(name.to_string())
}

/// CON, PRN, AUX, NUL, COM1~9, LPT1~9 — 확장자가 붙어도(`con.txt`) 예약어다.
fn is_reserved(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && matches!(stem.as_bytes()[3], b'1'..=b'9'))
}

/// `parent\name` 이 이미 있으면 `name (2)`, `name (3)` … 첫 빈 이름을 고른다.
/// 남의 폴더에 섞여 들어가지 않게 하는 것이 목적이다 — 있는 폴더를 "만든 척" 하지 않는다.
pub fn unique_child(parent: &Path, name: &str, exists: &dyn Fn(&Path) -> bool) -> Result<PathBuf, String> {
    let first = parent.join(name);
    if !exists(&first) {
        return Ok(first);
    }
    (2..=999)
        .map(|n| parent.join(format!("{name} ({n})")))
        .find(|p| !exists(p))
        .ok_or_else(|| "같은 이름의 폴더가 너무 많습니다. 다른 이름을 적어 주세요".into())
}

/// 만들 위치(부모 폴더). 사용자가 고르지 않았으면 기본값, 골랐으면 **이미 있는** 절대 경로여야 한다.
pub fn resolve_parent(chosen: Option<&str>, default: Option<PathBuf>, is_dir: &dyn Fn(&Path) -> bool) -> Result<PathBuf, String> {
    match chosen.map(str::trim).filter(|s| !s.is_empty()) {
        None => default.ok_or_else(|| "문서 폴더를 찾을 수 없습니다. [위치 바꾸기] 로 골라 주세요".into()),
        Some(c) => {
            let p = PathBuf::from(c);
            if !p.is_absolute() {
                return Err("위치는 전체 경로여야 합니다".into());
            }
            if !is_dir(&p) {
                return Err(format!("위치를 찾을 수 없습니다: {c}"));
            }
            Ok(p)
        }
    }
}

/// 기본 위치 `문서\Deskboard`. 문서 폴더를 OneDrive 로 옮긴 PC 도 셸이 알려 주는 곳을 따른다.
pub fn default_parent() -> Option<PathBuf> {
    dirs::document_dir().map(|d| d.join("Deskboard"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    const ROOT: &str = "C:\\docs";
    #[cfg(not(windows))]
    const ROOT: &str = "/docs";

    fn root() -> PathBuf {
        PathBuf::from(ROOT)
    }

    #[test]
    fn a_plain_name_is_trimmed_and_accepted() {
        assert_eq!(validate_folder_name("  게임 바로가기 ").unwrap(), "게임 바로가기");
        assert_eq!(validate_folder_name("v1.2 notes").unwrap(), "v1.2 notes");
    }

    #[test]
    fn empty_or_blank_names_are_rejected() {
        assert!(validate_folder_name("").is_err());
        assert!(validate_folder_name("   ").is_err());
    }

    #[test]
    fn length_is_checked_in_characters_at_the_boundary() {
        assert!(validate_folder_name(&"가".repeat(MAX_NAME)).is_ok());
        assert!(validate_folder_name(&"가".repeat(MAX_NAME + 1)).is_err());
    }

    #[test]
    fn path_separators_and_windows_forbidden_characters_are_rejected() {
        for bad in ["a/b", "a\\b", "..\\up", "c:", "what?", "star*", "pipe|", "<x>", "q\"", "tab\there"] {
            assert!(validate_folder_name(bad).is_err(), "{bad} 는 거절돼야 한다");
        }
    }

    #[test]
    fn dots_and_reserved_device_names_are_rejected() {
        for bad in [".", "..", "ends.", "CON", "con", "nul.txt", "COM1", "lpt9", "Aux "] {
            assert!(validate_folder_name(bad).is_err(), "{bad} 는 거절돼야 한다");
        }
        // 예약어와 비슷할 뿐인 이름은 된다
        for ok in ["CONSOLE", "COM0", "COM10", "LPT", "nullable"] {
            assert!(validate_folder_name(ok).is_ok(), "{ok} 는 받아야 한다");
        }
    }

    #[test]
    fn a_free_name_is_used_as_is() {
        let got = unique_child(&root(), "메모", &|_| false).unwrap();
        assert_eq!(got, root().join("메모"));
    }

    #[test]
    fn a_taken_name_gets_the_first_free_number() {
        // Arrange — "메모", "메모 (2)" 가 이미 있다
        let taken = [root().join("메모"), root().join("메모 (2)")];
        let exists = |p: &Path| taken.iter().any(|t| t == p);
        // Act
        let got = unique_child(&root(), "메모", &exists).unwrap();
        // Assert
        assert_eq!(got, root().join("메모 (3)"));
    }

    #[test]
    fn gives_up_with_a_reason_when_every_number_is_taken() {
        assert!(unique_child(&root(), "x", &|_| true).is_err());
    }

    #[test]
    fn no_choice_means_the_default_location() {
        let got = resolve_parent(None, Some(root().join("Deskboard")), &|_| false).unwrap();
        assert_eq!(got, root().join("Deskboard"));
        assert_eq!(resolve_parent(Some("  "), Some(root()), &|_| false).unwrap(), root());
    }

    #[test]
    fn no_documents_folder_and_no_choice_is_an_error() {
        assert!(resolve_parent(None, None, &|_| true).is_err());
    }

    #[test]
    fn a_chosen_location_must_exist_and_be_absolute() {
        let is = |p: &Path| p == root().as_path();
        assert_eq!(resolve_parent(Some(ROOT), None, &is).unwrap(), root());
        assert!(resolve_parent(Some("relative\\dir"), None, &|_| true).is_err());
        assert!(resolve_parent(Some(&root().join("gone").to_string_lossy()), None, &is).is_err());
    }
}
