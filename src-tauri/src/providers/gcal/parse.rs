//! Google Calendar API 응답 → 위젯이 그리는 일정. 네트워크·Tauri 와 떼어 둔 순수 함수들.
//!
//! 위젯의 일정 형식(`calendar/store.rs::CalendarEvent`)과 맞춘다:
//! - 시각은 **로컬** `yyyy-MM-ddTHH:mm`, 종일은 `yyyy-MM-dd`.
//! - 종일 일정의 종료일은 **그날 포함**. 구글은 종료일을 **포함하지 않으므로**(`end.date` = 다음날) 하루 뺀다.
//! - 반복은 `singleEvents=true` 로 구글이 회차를 펼쳐 준다 — 우리 쪽 반복 규칙(`repeat`)은 비워 둔다.

use chrono::{DateTime, Duration, NaiveDate, TimeZone};
use serde::{Deserialize, Serialize};

pub const SOURCE: &str = "google";

// --- 응답 형식 (필요한 필드만) ------------------------------------------

#[derive(Debug, Deserialize, Default)]
pub struct CalendarList {
    #[serde(default)]
    pub items: Vec<CalendarEntry>,
    #[serde(rename = "nextPageToken")]
    pub next_page_token: Option<String>,
}

#[derive(Debug, Deserialize, Clone)]
pub struct CalendarEntry {
    pub id: String,
    #[serde(default)]
    pub summary: String,
    #[serde(rename = "summaryOverride")]
    pub summary_override: Option<String>,
    #[serde(rename = "backgroundColor")]
    pub background_color: Option<String>,
    /// 구글 캘린더 화면에서 체크해 둔 캘린더 — 사용자가 "보겠다"고 고른 것.
    #[serde(default)]
    pub selected: bool,
    #[serde(default)]
    pub primary: bool,
    #[serde(default)]
    pub hidden: bool,
}

#[derive(Debug, Deserialize, Default)]
pub struct EventList {
    #[serde(default)]
    pub items: Vec<RawEvent>,
    #[serde(rename = "nextPageToken")]
    pub next_page_token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct RawEvent {
    pub id: String,
    #[serde(default)]
    pub status: String,
    pub summary: Option<String>,
    pub description: Option<String>,
    #[serde(rename = "htmlLink", default)]
    pub html_link: String,
    pub start: Option<RawTime>,
    pub end: Option<RawTime>,
}

#[derive(Debug, Deserialize)]
pub struct RawTime {
    pub date: Option<String>,
    #[serde(rename = "dateTime")]
    pub date_time: Option<String>,
}

// --- 위젯에 보내는 형식 -------------------------------------------------

/// 표시할 캘린더 하나.
#[derive(Debug, Clone, PartialEq)]
pub struct CalInfo {
    pub id: String,
    pub name: String,
    pub color: String,
}

/// 위젯의 `CalendarEvent` 와 같은 모양 + 구글 전용 필드. 프론트는 `source` 로 읽기 전용을 가린다.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct GoogleEvent {
    /// `g:<캘린더 id>:<이벤트 id>` — 로컬 일정 id(uuid)와 겹치지 않고, 같은 일정이 두 캘린더에 있어도 따로 센다.
    pub id: String,
    pub title: String,
    pub starts_at: String,
    pub ends_at: String,
    pub all_day: bool,
    pub color: String,
    pub note: String,
    pub repeat: String,
    pub repeat_until: String,
    pub remind_min: i64,
    pub source: &'static str,
    pub html_link: String,
    pub calendar_name: String,
}

/// 위젯에 보일 캘린더 — 구글에서 체크해 둔 것 + 기본 캘린더. 숨긴 것은 뺀다. 기본 캘린더가 맨 앞.
pub fn shown_calendars(entries: &[CalendarEntry]) -> Vec<CalInfo> {
    let mut v: Vec<&CalendarEntry> = entries.iter().filter(|c| !c.hidden && (c.selected || c.primary)).collect();
    v.sort_by_key(|c| !c.primary); // 안정 정렬 — 나머지는 구글 순서 그대로
    v.into_iter()
        .map(|c| CalInfo {
            id: c.id.clone(),
            name: c.summary_override.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| c.summary.clone()),
            color: safe_color(c.background_color.as_deref()),
        })
        .collect()
}

/// 기본 캘린더의 id 는 계정 이메일이다 — 별도 프로필 권한 없이 "어느 계정에 연결됐는지" 를 보여 준다.
pub fn account_of(entries: &[CalendarEntry]) -> String {
    entries.iter().find(|c| c.primary).map(|c| c.id.clone()).unwrap_or_default()
}

/// `#rrggbb` 만 통과시킨다 — 이 값은 CSS `background` 로 그대로 들어간다.
pub fn safe_color(c: Option<&str>) -> String {
    match c {
        Some(s) if s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|ch| ch.is_ascii_hexdigit()) => s.to_ascii_lowercase(),
        _ => String::new(),
    }
}

/// 구글 시각 하나를 로컬 문자열로. `(값, 종일인가)`. 형식이 틀리면 None.
fn local_time<Tz: TimeZone>(t: &RawTime, tz: &Tz) -> Option<(String, bool)>
where
    Tz::Offset: std::fmt::Display,
{
    if let Some(dt) = &t.date_time {
        let parsed = DateTime::parse_from_rfc3339(dt).ok()?;
        return Some((parsed.with_timezone(tz).format("%Y-%m-%dT%H:%M").to_string(), false));
    }
    let d = NaiveDate::parse_from_str(t.date.as_deref()?, "%Y-%m-%d").ok()?;
    Some((d.format("%Y-%m-%d").to_string(), true))
}

/// 이벤트 하나 → 위젯 일정. 취소된 회차·시각이 없는 이벤트는 None.
pub fn convert<Tz: TimeZone>(ev: &RawEvent, cal: &CalInfo, tz: &Tz) -> Option<GoogleEvent>
where
    Tz::Offset: std::fmt::Display,
{
    if ev.status == "cancelled" {
        return None;
    }
    let (starts_at, all_day) = local_time(ev.start.as_ref()?, tz)?;
    let (mut ends_at, _) = ev.end.as_ref().and_then(|e| local_time(e, tz)).unwrap_or_else(|| (starts_at.clone(), all_day));
    if all_day {
        // 구글: 종료일 미포함 → 우리: 포함. 하루짜리(15일~16일)는 15일~15일이 된다.
        if let Ok(d) = NaiveDate::parse_from_str(&ends_at, "%Y-%m-%d") {
            ends_at = (d - Duration::days(1)).format("%Y-%m-%d").to_string();
        }
    }
    if ends_at < starts_at {
        ends_at = starts_at.clone(); // 깨진 값이 와도 위젯의 날짜 계산이 뒤집히지 않게
    }
    let title = ev.summary.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("(제목 없음)");
    Some(GoogleEvent {
        id: format!("g:{}:{}", cal.id, ev.id),
        title: title.to_string(),
        starts_at,
        ends_at,
        all_day,
        color: cal.color.clone(),
        note: ev.description.as_deref().map(strip_html).unwrap_or_default(),
        repeat: String::new(),
        repeat_until: String::new(),
        remind_min: -1,
        source: SOURCE,
        html_link: if ev.html_link.starts_with("https://") { ev.html_link.clone() } else { String::new() },
        calendar_name: cal.name.clone(),
    })
}

/// 설명은 HTML 일 수 있다 — 위젯은 글자로만 보여 주므로 태그를 걷고 줄바꿈만 살린다.
pub fn strip_html(s: &str) -> String {
    let s = s.replace("<br>", "\n").replace("<br/>", "\n").replace("<br />", "\n").replace("</p>", "\n");
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    let mut chars = s.chars().peekable();
    while let Some(ch) = chars.next() {
        // 태그로 보는 것은 `<` 바로 뒤가 글자·`/`·`!` 일 때뿐 — 평문 설명의 "a < b" 는 그대로 둔다
        let opens_tag = ch == '<' && chars.peek().is_some_and(|n| n.is_ascii_alphabetic() || *n == '/' || *n == '!');
        match ch {
            _ if !in_tag && opens_tag => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&")
        .trim()
        .to_string()
}

/// 위젯이 묻는 날짜 범위 `[from, to)`(`yyyy-MM-dd`) → API 의 `timeMin`/`timeMax`(RFC 3339, 로컬 자정).
pub fn range_bounds<Tz: TimeZone>(from: &str, to: &str, tz: &Tz) -> Result<(String, String), String>
where
    Tz::Offset: std::fmt::Display,
{
    let day = |s: &str| NaiveDate::parse_from_str(s, "%Y-%m-%d").map_err(|_| format!("날짜 형식이 잘못됐습니다: {s}"));
    let (a, b) = (day(from)?, day(to)?);
    if b <= a {
        return Err("조회 범위가 비었습니다".into());
    }
    let midnight = |d: NaiveDate| {
        // 자정이 없는 날(서머타임 시작)도 있다 — 가장 이른 유효 시각을 쓴다
        tz.from_local_datetime(&d.and_hms_opt(0, 0, 0).unwrap())
            .earliest()
            .or_else(|| tz.from_local_datetime(&d.and_hms_opt(1, 0, 0).unwrap()).earliest())
            .map(|t| t.to_rfc3339())
            .ok_or_else(|| "로컬 시각을 계산하지 못했습니다".to_string())
    };
    Ok((midnight(a)?, midnight(b)?))
}

/// API 상태 코드 → 사용자에게 보일 분류.
#[derive(Debug, PartialEq)]
pub enum ApiFailure {
    /// 액세스 토큰이 거부됨 — 갱신 후 한 번 더 시도한다.
    Unauthorized,
    /// 너무 자주 불렀다 — 잠시 쉰다.
    RateLimited,
    /// API 를 켜지 않았거나 권한이 없다 — 사용자가 고쳐야 한다.
    Forbidden(String),
    Other(String),
}

pub fn classify(status: u16, body: &str) -> ApiFailure {
    let reason = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(str::to_string))
        .unwrap_or_default();
    match status {
        401 => ApiFailure::Unauthorized,
        429 => ApiFailure::RateLimited,
        403 if body.contains("rateLimitExceeded") || body.contains("userRateLimitExceeded") => ApiFailure::RateLimited,
        403 if body.contains("accessNotConfigured") || body.contains("SERVICE_DISABLED") => {
            ApiFailure::Forbidden("Google Cloud 프로젝트에서 Google Calendar API 를 사용 설정하세요".into())
        }
        403 => ApiFailure::Forbidden(if reason.is_empty() { "권한이 없습니다 (403)".into() } else { format!("권한이 없습니다: {reason}") }),
        _ => ApiFailure::Other(if reason.is_empty() { format!("구글 응답 오류 ({status})") } else { format!("구글 응답 오류 ({status}): {reason}") }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::FixedOffset;

    fn kst() -> FixedOffset {
        FixedOffset::east_opt(9 * 3600).unwrap()
    }
    fn cal() -> CalInfo {
        CalInfo { id: "me@gmail.com".into(), name: "내 캘린더".into(), color: "#7986cb".into() }
    }
    fn raw(json: &str) -> RawEvent {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn a_one_day_all_day_event_ends_on_the_same_day() {
        // Arrange — 구글은 종료일을 포함하지 않는다
        let ev = raw(r#"{"id":"a","summary":"휴가","start":{"date":"2026-12-15"},"end":{"date":"2026-12-16"}}"#);
        // Act
        let g = convert(&ev, &cal(), &kst()).unwrap();
        // Assert
        assert_eq!((g.starts_at.as_str(), g.ends_at.as_str(), g.all_day), ("2026-12-15", "2026-12-15", true));
    }

    #[test]
    fn a_multi_day_all_day_event_keeps_its_last_day() {
        let ev = raw(r#"{"id":"a","summary":"출장","start":{"date":"2026-12-29"},"end":{"date":"2027-01-02"}}"#);
        let g = convert(&ev, &cal(), &kst()).unwrap();
        assert_eq!((g.starts_at.as_str(), g.ends_at.as_str()), ("2026-12-29", "2027-01-01"));
    }

    #[test]
    fn timed_events_are_shown_in_local_time_whatever_zone_they_were_written_in() {
        // Arrange — UTC 로 적힌 회의
        let ev = raw(r#"{"id":"m","summary":"회의","start":{"dateTime":"2026-12-15T23:30:00Z"},"end":{"dateTime":"2026-12-16T00:30:00Z"}}"#);
        // Act
        let g = convert(&ev, &cal(), &kst()).unwrap();
        // Assert — 한국 시간으로는 다음날 아침
        assert_eq!((g.starts_at.as_str(), g.ends_at.as_str(), g.all_day), ("2026-12-16T08:30", "2026-12-16T09:30", false));
    }

    #[test]
    fn cancelled_instances_are_dropped() {
        let ev = raw(r#"{"id":"x","status":"cancelled","start":{"date":"2026-12-15"},"end":{"date":"2026-12-16"}}"#);
        assert!(convert(&ev, &cal(), &kst()).is_none());
    }

    #[test]
    fn an_event_without_a_start_is_dropped_not_a_panic() {
        assert!(convert(&raw(r#"{"id":"x"}"#), &cal(), &kst()).is_none());
        assert!(convert(&raw(r#"{"id":"x","start":{"dateTime":"garbage"}}"#), &cal(), &kst()).is_none());
    }

    #[test]
    fn a_missing_title_and_a_reversed_end_are_tidied() {
        let ev = raw(r#"{"id":"x","summary":"  ","start":{"dateTime":"2026-12-15T10:00:00+09:00"},"end":{"dateTime":"2026-12-15T09:00:00+09:00"}}"#);
        let g = convert(&ev, &cal(), &kst()).unwrap();
        assert_eq!(g.title, "(제목 없음)");
        assert_eq!(g.ends_at, g.starts_at);
    }

    #[test]
    fn ids_carry_the_calendar_and_fields_match_the_widget_shape() {
        let ev = raw(r#"{"id":"e1","summary":"t","htmlLink":"https://www.google.com/calendar/event?eid=1","start":{"date":"2026-12-15"},"end":{"date":"2026-12-16"}}"#);
        let g = convert(&ev, &cal(), &kst()).unwrap();
        assert_eq!(g.id, "g:me@gmail.com:e1");
        assert_eq!(g.source, "google");
        assert_eq!(g.remind_min, -1);
        assert_eq!(g.color, "#7986cb");
        assert_eq!(g.calendar_name, "내 캘린더");
        assert!(g.html_link.starts_with("https://"));
    }

    #[test]
    fn a_non_https_link_is_not_passed_to_the_widget() {
        let ev = raw(r#"{"id":"e1","htmlLink":"javascript:alert(1)","start":{"date":"2026-12-15"}}"#);
        assert_eq!(convert(&ev, &cal(), &kst()).unwrap().html_link, "");
    }

    #[test]
    fn html_descriptions_become_plain_text() {
        assert_eq!(strip_html("<b>회의실</b> A<br>준비물: 노트북 &amp; 충전기"), "회의실 A\n준비물: 노트북 & 충전기");
        assert_eq!(strip_html("a < b, 3<5"), "a < b, 3<5"); // 태그가 아닌 '<' 는 남긴다
        assert_eq!(strip_html(""), "");
    }

    #[test]
    fn only_checked_visible_calendars_are_shown_primary_first() {
        // Arrange
        let list: CalendarList = serde_json::from_str(r##"{"items":[
            {"id":"holiday","summary":"공휴일","selected":true,"backgroundColor":"#16A765"},
            {"id":"me@gmail.com","summary":"me@gmail.com","summaryOverride":"내 일정","primary":true,"selected":true,"backgroundColor":"#9fc6e7"},
            {"id":"off","summary":"꺼 둔 것","selected":false},
            {"id":"hid","summary":"숨김","selected":true,"hidden":true}
        ]}"##).unwrap();
        // Act
        let shown = shown_calendars(&list.items);
        // Assert
        assert_eq!(shown.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["me@gmail.com", "holiday"]);
        assert_eq!(shown[0].name, "내 일정");
        assert_eq!(shown[1].color, "#16a765");
        assert_eq!(account_of(&list.items), "me@gmail.com");
    }

    #[test]
    fn colors_that_are_not_plain_hex_are_dropped() {
        assert_eq!(safe_color(Some("#ABCDEF")), "#abcdef");
        assert_eq!(safe_color(Some("red;background:url(x)")), "");
        assert_eq!(safe_color(Some("#abc")), "");
        assert_eq!(safe_color(None), "");
    }

    #[test]
    fn range_bounds_are_local_midnights() {
        let (a, b) = range_bounds("2026-11-29", "2027-01-10", &kst()).unwrap();
        assert_eq!(a, "2026-11-29T00:00:00+09:00");
        assert_eq!(b, "2027-01-10T00:00:00+09:00");
    }

    #[test]
    fn range_bounds_reject_bad_or_empty_ranges() {
        assert!(range_bounds("2026-13-01", "2027-01-10", &kst()).is_err());
        assert!(range_bounds("2026-12-15", "2026-12-15", &kst()).is_err());
    }

    #[test]
    fn api_failures_are_classified() {
        assert_eq!(classify(401, ""), ApiFailure::Unauthorized);
        assert_eq!(classify(429, ""), ApiFailure::RateLimited);
        assert_eq!(classify(403, r#"{"error":{"errors":[{"reason":"rateLimitExceeded"}]}}"#), ApiFailure::RateLimited);
        assert!(matches!(classify(403, r#"{"error":{"message":"x","errors":[{"reason":"accessNotConfigured"}]}}"#), ApiFailure::Forbidden(m) if m.contains("Calendar API")));
        assert!(matches!(classify(500, r#"{"error":{"message":"Backend Error"}}"#), ApiFailure::Other(m) if m.contains("Backend Error")));
    }
}
