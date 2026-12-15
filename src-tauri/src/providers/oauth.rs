//! OAuth PKCE 공용 유틸 (Spotify, Claude, Google 로그인이 공유).

use base64::Engine;
use rand::RngCore;
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

pub fn b64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// (code_verifier, code_challenge[S256])
pub fn pkce_pair() -> (String, String) {
    let mut raw = [0u8; 64];
    rand::rng().fill_bytes(&mut raw);
    let verifier = b64url(&raw);
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

pub fn random_state() -> String {
    let mut raw = [0u8; 24];
    rand::rng().fill_bytes(&mut raw);
    b64url(&raw)
}

/// 루프백 리다이렉트를 기다리다 생길 수 있는 일. 각 서비스가 자기 오류로 바꿔 쓴다.
#[derive(Debug)]
pub enum CallbackError {
    Cancelled,
    Timeout,
    /// 사용자가 거부했거나 state 가 맞지 않는다 — 사용자에게 보일 문장.
    Rejected(String),
    Io(std::io::Error),
}

const DONE_PAGE: &str = r#"<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>deskboard</title></head>
<body style="font-family:sans-serif;background:#121212;color:#eee;display:flex;align-items:center;justify-content:center;height:100vh">
<div style="text-align:center"><h2 style="color:{accent}">{title}</h2><p>{message}</p></div></body></html>"#;

/// 이미 열어 둔 루프백 서버(`server`)로 리다이렉트를 기다려 `code` 를 돌려준다.
///
/// 서버를 밖에서 받는 이유: Google 은 **빈 포트를 아무거나** 써도 되므로(포트 0 → OS 가 고름)
/// 포트를 알아야 리다이렉트 URI 를 만들 수 있다. Spotify 는 등록한 고정 포트를 연다.
/// 취소·타임아웃은 200ms 안에 알아챈다 — 그 뒤 서버가 drop 되며 포트를 놓는다.
pub fn wait_for_code(
    server: &tiny_http::Server,
    expected_state: &str,
    cancel: &AtomicBool,
    timeout: Duration,
    accent: &str,
) -> Result<String, CallbackError> {
    let deadline = Instant::now() + timeout;
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(CallbackError::Cancelled);
        }
        if Instant::now() >= deadline {
            return Err(CallbackError::Timeout);
        }
        let Some(req) = server.recv_timeout(Duration::from_millis(200)).map_err(CallbackError::Io)? else { continue };
        let url = url::Url::parse(&format!("http://x{}", req.url())).ok();
        let q = |k: &str| url.as_ref().and_then(|u| u.query_pairs().find(|(a, _)| a == k).map(|(_, v)| v.to_string()));

        let (title, msg, outcome) = if let Some(code) = q("code") {
            if q("state").as_deref() != Some(expected_state) {
                ("로그인 실패", "state 값이 일치하지 않습니다. 다시 시도하세요.".to_string(), Some(Err(CallbackError::Rejected("state 불일치".into()))))
            } else {
                ("로그인 완료", "deskboard 로 돌아가세요. 이 창은 닫아도 됩니다.".to_string(), Some(Ok(code)))
            }
        } else if let Some(err) = q("error") {
            ("로그인 실패", format!("승인이 거부되었습니다 ({err})."), Some(Err(CallbackError::Rejected(format!("승인 거부: {err}")))))
        } else {
            ("deskboard", "인증 대기 중...".to_string(), None) // favicon 등
        };
        let body = DONE_PAGE.replace("{accent}", accent).replace("{title}", title).replace("{message}", &msg);
        let resp = tiny_http::Response::from_string(body)
            .with_header(tiny_http::Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
        let _ = req.respond(resp);
        if let Some(o) = outcome {
            return o;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_challenge_is_s256_of_verifier() {
        let (v, c) = pkce_pair();
        assert!(v.len() >= 43 && v.len() <= 128);
        assert_eq!(c, b64url(&Sha256::digest(v.as_bytes())));
        assert!(!c.contains('=') && !c.contains('+') && !c.contains('/'));
    }

    #[test]
    fn rfc7636_vector() {
        // RFC 7636 Appendix B
        let v = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(b64url(&Sha256::digest(v.as_bytes())), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn a_callback_on_an_os_chosen_port_rejects_a_wrong_state() {
        // Arrange — Google 로그인처럼 포트 0 으로 열고 실제 포트를 읽는다
        let server = tiny_http::Server::http(("127.0.0.1", 0)).unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let h = std::thread::spawn(move || wait_for_code(&server, "good", &AtomicBool::new(false), Duration::from_secs(5), "#4285F4"));
        std::thread::sleep(Duration::from_millis(100));
        // Act
        let _ = reqwest::blocking::get(format!("http://127.0.0.1:{port}/?code=XYZ&state=evil"));
        // Assert
        assert!(matches!(h.join().unwrap(), Err(CallbackError::Rejected(_))));
    }

    #[test]
    fn a_callback_wait_gives_up_after_the_timeout() {
        let server = tiny_http::Server::http(("127.0.0.1", 0)).unwrap();
        let r = wait_for_code(&server, "s", &AtomicBool::new(false), Duration::from_millis(50), "#fff");
        assert!(matches!(r, Err(CallbackError::Timeout)));
    }
}
