//! 일정 알림 — 언제 울릴지 정하는 순수 함수. 실제로 띄우는 일은 `mod.rs` 의 루프가 한다.
//!
//! 루프는 30초마다 "지난번 확인 뒤부터 지금까지" 사이에 울릴 시각이 든 회차를 찾는다.
//! 앱이 꺼져 있던 동안 지나간 알림은 **울리지 않는다** — 켜자마자 지난 알림이 몰려오면
//! 무엇이 지금 일인지 알 수 없다. 첫 확인의 시작점이 앱 시작 시각인 이유다.

use super::store::CalendarEvent;
use chrono::{Duration, NaiveDateTime, NaiveTime};

/// 종일 일정은 이 시각을 "시작"으로 보고 알림을 계산한다 (당일 알림 = 그날 오전 9시).
pub const ALL_DAY_AT: (u32, u32) = (9, 0);

pub struct Due {
    /// 회차를 가리키는 열쇠 — 일정 id + 회차 시작 (로그·테스트용).
    pub key: String,
    pub title: String,
    pub body: String,
}

/// 회차의 알림 시각. 알림이 꺼져 있거나 날짜를 못 읽으면 None.
pub fn fire_at(ev: &CalendarEvent) -> Option<NaiveDateTime> {
    if ev.remind_min < 0 {
        return None;
    }
    let start = if ev.all_day {
        chrono::NaiveDate::parse_from_str(ev.starts_at.get(..10)?, "%Y-%m-%d")
            .ok()?
            .and_time(NaiveTime::from_hms_opt(ALL_DAY_AT.0, ALL_DAY_AT.1, 0)?)
    } else {
        NaiveDateTime::parse_from_str(&ev.starts_at, "%Y-%m-%dT%H:%M")
            .or_else(|_| NaiveDateTime::parse_from_str(&ev.starts_at, "%Y-%m-%dT%H:%M:%S"))
            .ok()?
    };
    Some(start - Duration::minutes(ev.remind_min))
}

/// `(after, until]` 사이에 울릴 회차들.
pub fn due(events: &[CalendarEvent], after: NaiveDateTime, until: NaiveDateTime) -> Vec<Due> {
    events
        .iter()
        .filter_map(|ev| {
            let at = fire_at(ev)?;
            (after < at && at <= until).then(|| Due {
                key: format!("{}@{}", ev.id, ev.starts_at),
                title: ev.title.clone(),
                body: describe(ev),
            })
        })
        .collect()
}

/// 알림 본문 — "오늘 14:00 시작" / "내일 종일" 처럼 언제인지를 말한다.
fn describe(ev: &CalendarEvent) -> String {
    let when = match ev.remind_min {
        0 => "지금".to_string(),
        m if m % 1440 == 0 => format!("{}일 뒤", m / 1440),
        m if m % 60 == 0 => format!("{}시간 뒤", m / 60),
        m => format!("{m}분 뒤"),
    };
    if ev.all_day {
        if ev.remind_min == 0 { "오늘 종일".into() } else { format!("{when} 종일") }
    } else {
        format!("{when} 시작 · {}", ev.starts_at.get(11..16).unwrap_or(""))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(s: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M").unwrap()
    }
    fn ev(start: &str, all_day: bool, remind: i64) -> CalendarEvent {
        CalendarEvent { id: "e".into(), title: "회의".into(), starts_at: start.into(), ends_at: start.into(), all_day, remind_min: remind, ..Default::default() }
    }

    #[test]
    fn timed_event_fires_minutes_before_start() {
        assert_eq!(fire_at(&ev("2026-12-10T14:00", false, 10)), Some(t("2026-12-10T13:50")));
    }

    #[test]
    fn all_day_event_counts_from_nine_in_the_morning() {
        assert_eq!(fire_at(&ev("2026-12-10", true, 0)), Some(t("2026-12-10T09:00")));
        assert_eq!(fire_at(&ev("2026-12-10", true, 1440)), Some(t("2026-12-09T09:00")));
    }

    #[test]
    fn no_reminder_means_no_fire_time() {
        assert_eq!(fire_at(&ev("2026-12-10T14:00", false, -1)), None);
    }

    #[test]
    fn due_window_excludes_start_and_includes_end() {
        // Arrange: 13:50 에 울릴 일정
        let e = [ev("2026-12-10T14:00", false, 10)];
        // Act / Assert
        assert_eq!(due(&e, t("2026-12-10T13:49"), t("2026-12-10T13:50")).len(), 1);
        assert_eq!(due(&e, t("2026-12-10T13:50"), t("2026-12-10T13:51")).len(), 0, "직전 확인에서 이미 울렸다");
        assert_eq!(due(&e, t("2026-12-10T13:40"), t("2026-12-10T13:49")).len(), 0, "아직 아니다");
    }

    #[test]
    fn occurrences_have_distinct_keys() {
        let a = ev("2026-12-10T14:00", false, 0);
        let b = CalendarEvent { starts_at: "2026-12-11T14:00".into(), ..a.clone() };
        let got = due(&[a, b], t("2026-12-10T00:00"), t("2026-12-12T00:00"));
        assert_eq!(got.len(), 2);
        assert_ne!(got[0].key, got[1].key);
    }

    #[test]
    fn body_says_when() {
        let got = due(&[ev("2026-12-10T14:00", false, 60)], t("2026-12-10T12:00"), t("2026-12-10T13:00"));
        assert_eq!(got[0].body, "1시간 뒤 시작 · 14:00");
    }
}
