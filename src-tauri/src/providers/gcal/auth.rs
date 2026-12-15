//! Google OAuth — 데스크톱 앱 클라이언트 + PKCE + 루프백 리다이렉트.
//!
//! - 클라이언트 id/secret 은 **사용자가 자기 Google Cloud 프로젝트에서 만들어 넣는다**
//!   (`docs/GOOGLE_CALENDAR.md`). 저장소·설치본에는 들어 있지 않다.
//! - 데스크톱 클라이언트의 secret 은 Google 스스로 "비밀이 아니다(public client)" 라고 말하지만,
//!   토큰 교환에서 요구하는 경우가 보고돼 있어 받으면 함께 보낸다. 비어 있으면 PKCE 만으로 시도한다.
//! - 리다이렉트는 `http://127.0.0.1:<빈 포트>` — 데스크톱 클라이언트는 포트를 등록할 필요가 없다.
//! - 권한은 `calendar.readonly` 하나. 쓰기(양방향)는 범위가 커서 이번에는 넣지 않았다.

use crate::providers::secrets;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const SCOPE: &str = "https://www.googleapis.com/auth/calendar.readonly";
const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AuthFile {
    pub client_id: String,
    #[serde(default)]
    pub client_secret: String,
    pub token: Option<Token>,
    /// 연결된 계정(기본 캘린더 id = 이메일). 화면에 보여 주기만 한다.
    #[serde(default)]
    pub account: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Token {
    pub access_token: String,
    pub refresh_token: String,
    /// unix seconds
    pub expires_at: u64,
}

impl Token {
    pub fn expires_soon(&self, now: u64) -> bool {
        now + 60 >= self.expires_at
    }
}

#[derive(Debug, thiserror::Error)]
pub enum AuthError {
    #[error("{0}")]
    Invalid(String),
    /// 리프레시 토큰이 더는 통하지 않는다 — 사용자가 접근을 취소했거나, 앱이 "테스트" 상태라 7일이 지났다.
    #[error("구글 연결이 만료됐어요. 다시 연결해 주세요")]
    Revoked,
    #[error("로그인을 취소했습니다")]
    Cancelled,
    #[error("시간 안에 브라우저 승인이 오지 않았습니다")]
    Timeout,
    #[error("인터넷에 연결할 수 없어요")]
    Offline,
    #[error("파일 오류: {0}")]
    Io(#[from] std::io::Error),
}

impl From<reqwest::Error> for AuthError {
    fn from(e: reqwest::Error) -> Self {
        if e.is_connect() || e.is_timeout() { AuthError::Offline } else { AuthError::Invalid(format!("네트워크 오류: {e}")) }
    }
}

pub fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

pub fn redirect_uri(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

pub fn authorize_url(client_id: &str, redirect_uri: &str, state: &str, challenge: &str) -> String {
    let mut u = url::Url::parse(AUTH_URL).unwrap();
    u.query_pairs_mut()
        .append_pair("client_id", client_id)
        .append_pair("response_type", "code")
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("scope", SCOPE)
        .append_pair("state", state)
        .append_pair("code_challenge_method", "S256")
        .append_pair("code_challenge", challenge)
        // 리프레시 토큰을 받으려면 offline. consent 를 붙여야 **다시 연결할 때도** 새 리프레시 토큰이 온다
        // (이미 승인한 계정이면 구글이 생략한다).
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent");
    u.to_string()
}

fn with_secret<'a>(mut form: Vec<(&'a str, &'a str)>, secret: &'a str) -> Vec<(&'a str, &'a str)> {
    if !secret.is_empty() {
        form.push(("client_secret", secret));
    }
    form
}

pub async fn exchange_code(http: &reqwest::Client, file: &AuthFile, redirect_uri: &str, code: &str, verifier: &str) -> Result<Token, AuthError> {
    let form = with_secret(
        vec![
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", redirect_uri),
            ("client_id", file.client_id.as_str()),
            ("code_verifier", verifier),
        ],
        &file.client_secret,
    );
    let res = http.post(TOKEN_URL).form(&form).send().await?;
    let status = res.status().as_u16();
    let body = res.text().await?;
    token_from_response(status, &body, None, now_secs())
}

pub async fn refresh(http: &reqwest::Client, file: &AuthFile, token: &Token) -> Result<Token, AuthError> {
    let form = with_secret(
        vec![
            ("grant_type", "refresh_token"),
            ("refresh_token", token.refresh_token.as_str()),
            ("client_id", file.client_id.as_str()),
        ],
        &file.client_secret,
    );
    let res = http.post(TOKEN_URL).form(&form).send().await?;
    let status = res.status().as_u16();
    let body = res.text().await?;
    token_from_response(status, &body, Some(&token.refresh_token), now_secs())
}

/// 연결 해제 시 구글 쪽에서도 권한을 거둔다. 실패해도(오프라인) 로컬 토큰은 지운다 —
/// 사용자는 myaccount.google.com 의 "타사 앱" 에서 직접 거둘 수 있다.
pub async fn revoke(http: &reqwest::Client, token: &Token) -> Result<(), AuthError> {
    let res = http.post(REVOKE_URL).form(&[("token", token.refresh_token.as_str())]).send().await?;
    if res.status().is_success() {
        Ok(())
    } else {
        Err(AuthError::Invalid(format!("토큰 폐기 실패 ({})", res.status())))
    }
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    expires_in: u64,
}

/// 토큰 응답 해석 (순수). 리프레시 응답에는 refresh_token 이 없으므로 `fallback_refresh` 를 이어 쓴다.
pub fn token_from_response(status: u16, body: &str, fallback_refresh: Option<&str>, now: u64) -> Result<Token, AuthError> {
    if !(200..300).contains(&status) {
        let err = serde_json::from_str::<serde_json::Value>(body).ok();
        let code = err.as_ref().and_then(|v| v["error"].as_str()).unwrap_or("");
        let desc = err.as_ref().and_then(|v| v["error_description"].as_str()).unwrap_or("");
        return Err(match code {
            "invalid_grant" if fallback_refresh.is_some() => AuthError::Revoked,
            "invalid_client" | "unauthorized_client" => AuthError::Invalid("Client ID 또는 Client Secret 이 맞지 않아요".into()),
            _ => AuthError::Invalid(format!("토큰 요청 실패 ({status}) {code} {desc}").trim().to_string()),
        });
    }
    let t: TokenResponse = serde_json::from_str(body).map_err(|e| AuthError::Invalid(format!("토큰 응답 형식 오류: {e}")))?;
    let refresh_token = t
        .refresh_token
        .or_else(|| fallback_refresh.map(str::to_string))
        .ok_or_else(|| AuthError::Invalid("refresh_token 이 없습니다. 다시 연결해 주세요".into()))?;
    Ok(Token { access_token: t.access_token, refresh_token, expires_at: now + t.expires_in })
}

// --- 저장 ---------------------------------------------------------------

/// 로그인 정보 파일 — DPAPI 로 암호화한다 (`providers/secrets`). 평문 사본은 만들지 않는다.
pub fn auth_path(app_data: &Path) -> PathBuf {
    app_data.join("google.dat")
}

pub fn load(path: &Path) -> AuthFile {
    match secrets::load(path) {
        Ok(Some(text)) => serde_json::from_str(&text).unwrap_or_default(),
        Ok(None) => AuthFile::default(),
        Err(e) => {
            log::warn!("google: 로그인 정보를 읽지 못했습니다: {e}");
            AuthFile::default()
        }
    }
}

pub fn save(path: &Path, f: &AuthFile) -> Result<(), AuthError> {
    let json = serde_json::to_string(f).map_err(|e| AuthError::Invalid(e.to_string()))?;
    secrets::save(path, &json).map_err(|e| AuthError::Invalid(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authorize_url_asks_for_read_only_offline_access_with_pkce() {
        // Arrange / Act
        let u = url::Url::parse(&authorize_url("cid.apps.googleusercontent.com", "http://127.0.0.1:53123", "st", "ch")).unwrap();
        let q = |k: &str| u.query_pairs().find(|(a, _)| a == k).map(|(_, v)| v.to_string());
        // Assert
        assert_eq!(u.host_str(), Some("accounts.google.com"));
        assert_eq!(q("scope").as_deref(), Some(SCOPE));
        assert_eq!(q("access_type").as_deref(), Some("offline"));
        assert_eq!(q("prompt").as_deref(), Some("consent"));
        assert_eq!(q("code_challenge_method").as_deref(), Some("S256"));
        assert_eq!(q("redirect_uri").as_deref(), Some("http://127.0.0.1:53123"));
        assert_eq!(q("state").as_deref(), Some("st"));
    }

    #[test]
    fn a_refresh_response_keeps_the_old_refresh_token() {
        let t = token_from_response(200, r#"{"access_token":"ya29.new","expires_in":3599,"token_type":"Bearer"}"#, Some("1//old"), 1000).unwrap();
        assert_eq!(t, Token { access_token: "ya29.new".into(), refresh_token: "1//old".into(), expires_at: 4599 });
    }

    #[test]
    fn a_first_login_without_a_refresh_token_is_an_error() {
        let r = token_from_response(200, r#"{"access_token":"a","expires_in":10}"#, None, 0);
        assert!(matches!(r, Err(AuthError::Invalid(m)) if m.contains("refresh_token")));
    }

    #[test]
    fn invalid_grant_on_refresh_means_the_connection_expired() {
        // 테스트 상태 앱의 7일 만료, 사용자가 접근 취소 — 모두 invalid_grant 로 온다
        let r = token_from_response(400, r#"{"error":"invalid_grant","error_description":"Token has been expired or revoked."}"#, Some("r"), 0);
        assert!(matches!(r, Err(AuthError::Revoked)));
    }

    #[test]
    fn a_wrong_client_is_reported_in_plain_words() {
        let r = token_from_response(401, r#"{"error":"invalid_client","error_description":"Unauthorized"}"#, None, 0);
        assert!(matches!(r, Err(AuthError::Invalid(m)) if m.contains("Client ID")));
    }

    #[test]
    fn expiry_check_has_a_minute_of_margin() {
        let t = Token { access_token: "a".into(), refresh_token: "r".into(), expires_at: 1000 };
        assert!(!t.expires_soon(939));
        assert!(t.expires_soon(940));
        assert!(t.expires_soon(2000));
    }

    #[test]
    fn the_secret_is_sent_only_when_given() {
        assert!(!with_secret(vec![("a", "b")], "").iter().any(|(k, _)| *k == "client_secret"));
        assert!(with_secret(vec![("a", "b")], "s").contains(&("client_secret", "s")));
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn saving_then_loading_round_trips_and_is_not_plain_text() {
        let dir = tempfile::tempdir().unwrap();
        let p = auth_path(dir.path());
        let f = AuthFile { client_id: "c".into(), client_secret: "s".into(), account: "me@gmail.com".into(),
            token: Some(Token { access_token: "ya29.secret".into(), refresh_token: "r".into(), expires_at: 1 }) };
        save(&p, &f).unwrap();
        assert_eq!(load(&p).token.unwrap().access_token, "ya29.secret");
        assert!(!String::from_utf8_lossy(&std::fs::read(&p).unwrap()).contains("ya29.secret"));
    }
}
