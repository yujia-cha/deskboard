//! 반복 일정 펼치기 — 저장은 원본 한 줄, 화면과 알림에는 **필요한 범위의 회차만** 만든다.
//!
//! 규칙은 단순하게 둔다: 매일 / 매주(같은 요일) / 매월(같은 날) / 매년(같은 월·일) + 끝나는 날.
//! 그 달에 그날이 없으면(31일, 2월 29일) **그 회차를 건너뛴다** — 말일로 당기면 "매월 31일"이
//! 30일·28일을 오가며 날짜가 흔들려 더 헷갈린다. 구글 캘린더도 건너뛴다.
//!
//! 여러 날 일정의 반복은 회차마다 기간을 통째로 옮긴다 (매주 금~일).

use chrono::{Datelike, Duration, NaiveDate};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Repeat {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

impl Repeat {
    /// 빈 문자열 = 반복 없음 → `Ok(None)`. 모르는 값은 오류.
    pub fn parse(s: &str) -> Result<Option<Self>, String> {
        Ok(Some(match s {
            "" => return Ok(None),
            "daily" => Self::Daily,
            "weekly" => Self::Weekly,
            "monthly" => Self::Monthly,
            "yearly" => Self::Yearly,
            other => return Err(format!("알 수 없는 반복 규칙: {other}")),
        }))
    }
}

/// n번째(0 = 원본) 회차의 시작 날짜. 그 달·해에 그날이 없으면 None.
pub fn nth_date(start: NaiveDate, rep: Repeat, n: u32) -> Option<NaiveDate> {
    match rep {
        Repeat::Daily => start.checked_add_signed(Duration::days(n as i64)),
        Repeat::Weekly => start.checked_add_signed(Duration::days(7 * n as i64)),
        Repeat::Monthly => {
            let (y, m) = month_after(start, n);
            NaiveDate::from_ymd_opt(y, m, start.day())
        }
        Repeat::Yearly => NaiveDate::from_ymd_opt(start.year() + n as i32, start.month(), start.day()),
    }
}

fn month_after(d: NaiveDate, n: u32) -> (i32, u32) {
    let total = d.year() * 12 + d.month0() as i32 + n as i32;
    (total.div_euclid(12), total.rem_euclid(12) as u32 + 1)
}

/// n번째 회차가 들어갈 기간의 **첫날** — 회차가 건너뛰어져도(None) 언제 멈출지 알 수 있게.
fn period_start(start: NaiveDate, rep: Repeat, n: u32) -> NaiveDate {
    match rep {
        Repeat::Daily | Repeat::Weekly => nth_date(start, rep, n).unwrap_or(NaiveDate::MAX),
        Repeat::Monthly => {
            let (y, m) = month_after(start, n);
            NaiveDate::from_ymd_opt(y, m, 1).unwrap_or(NaiveDate::MAX)
        }
        Repeat::Yearly => NaiveDate::from_ymd_opt(start.year() + n as i32, 1, 1).unwrap_or(NaiveDate::MAX),
    }
}

/// 끝없이 도는 것을 막는 상한 — 매일 반복을 27년 넘게 한 번에 펼칠 일은 없다.
const MAX_STEPS: u32 = 10_000;

/// `[from, to)` 와 겹치는 회차들의 시작 날짜.
///
/// 회차는 `[시작, 시작 + span_days]`(둘 다 포함) 를 차지한다. `until` 은 **회차 시작**이
/// 그날 이하인 것까지다 (그날 시작한 여러 날 회차는 끝까지 그린다).
pub fn occurrence_dates(
    start: NaiveDate,
    span_days: i64,
    rep: Repeat,
    until: Option<NaiveDate>,
    from: NaiveDate,
    to: NaiveDate,
) -> Vec<NaiveDate> {
    let span = span_days.max(0);
    // 매일·매주는 창 바로 앞 회차로 건너뛴다 — 몇 년 전에 시작한 매일 일정도 한 걸음이면 된다.
    let first = match rep {
        Repeat::Daily | Repeat::Weekly => {
            let step = if rep == Repeat::Daily { 1 } else { 7 };
            let behind = (from - start).num_days() - span;
            if behind > 0 { (behind / step) as u32 } else { 0 }
        }
        _ => 0,
    };
    let mut out = Vec::new();
    for n in first..first.saturating_add(MAX_STEPS) {
        let floor = period_start(start, rep, n);
        if floor >= to || until.is_some_and(|u| floor > u) {
            break;
        }
        let Some(d) = nth_date(start, rep, n) else { continue };
        if until.is_some_and(|u| d > u) || d >= to {
            break;
        }
        if d + Duration::days(span) >= from {
            out.push(d);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }
    fn ds(v: Vec<NaiveDate>) -> Vec<String> {
        v.into_iter().map(|x| x.format("%Y-%m-%d").to_string()).collect()
    }

    #[test]
    fn parses_known_rules_and_rejects_others() {
        assert_eq!(Repeat::parse(""), Ok(None));
        assert_eq!(Repeat::parse("weekly"), Ok(Some(Repeat::Weekly)));
        assert!(Repeat::parse("hourly").is_err());
    }

    #[test]
    fn weekly_within_a_month() {
        // Arrange: 2026-12-04 (금) 부터 매주
        // Act
        let got = occurrence_dates(d("2026-12-04"), 0, Repeat::Weekly, None, d("2026-12-01"), d("2027-01-01"));
        // Assert
        assert_eq!(ds(got), ["2026-12-04", "2026-12-11", "2026-12-18", "2026-12-25"]);
    }

    #[test]
    fn daily_started_long_ago_jumps_close_to_the_window() {
        let got = occurrence_dates(d("2000-01-01"), 0, Repeat::Daily, None, d("2026-12-10"), d("2026-12-13"));
        assert_eq!(ds(got), ["2026-12-10", "2026-12-11", "2026-12-12"]);
    }

    #[test]
    fn monthly_on_the_31st_skips_short_months() {
        let got = occurrence_dates(d("2027-01-31"), 0, Repeat::Monthly, None, d("2027-01-01"), d("2027-06-01"));
        assert_eq!(ds(got), ["2027-01-31", "2027-03-31", "2027-05-31"]);
    }

    #[test]
    fn yearly_on_feb_29_appears_only_in_leap_years() {
        let got = occurrence_dates(d("2024-02-29"), 0, Repeat::Yearly, None, d("2024-01-01"), d("2033-01-01"));
        assert_eq!(ds(got), ["2024-02-29", "2028-02-29", "2032-02-29"]);
    }

    #[test]
    fn until_is_inclusive_on_the_occurrence_start() {
        let got = occurrence_dates(d("2026-12-01"), 0, Repeat::Daily, Some(d("2026-12-03")), d("2026-11-01"), d("2027-01-01"));
        assert_eq!(ds(got), ["2026-12-01", "2026-12-02", "2026-12-03"]);
    }

    #[test]
    fn multi_day_occurrence_that_started_before_the_window_is_included() {
        // 매주 금~일(3일). 창이 월요일부터면 그 전 금요일 회차는 빠지고, 토요일부터면 들어온다.
        let start = d("2026-12-04");
        let from_sat = occurrence_dates(start, 2, Repeat::Weekly, None, d("2026-12-12"), d("2026-12-14"));
        assert_eq!(ds(from_sat), ["2026-12-11"]);
        let from_mon = occurrence_dates(start, 2, Repeat::Weekly, None, d("2026-12-14"), d("2026-12-17"));
        assert!(from_mon.is_empty());
    }

    #[test]
    fn nothing_before_the_series_starts() {
        let got = occurrence_dates(d("2027-03-01"), 0, Repeat::Monthly, None, d("2026-12-01"), d("2027-01-01"));
        assert!(got.is_empty());
    }

    #[test]
    fn window_end_is_exclusive() {
        let got = occurrence_dates(d("2026-12-01"), 0, Repeat::Weekly, None, d("2026-12-01"), d("2026-12-08"));
        assert_eq!(ds(got), ["2026-12-01"]);
    }
}
