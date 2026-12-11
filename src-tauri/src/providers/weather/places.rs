//! 날씨를 받아올 위치들 — 위젯마다 도시가 다를 수 있다.
//!
//! 예전에는 위치 하나·켜짐 하나만 알아서, 날씨 위젯을 둘 두면 마지막에 알린 도시가 이기고
//! 하나를 지우면 남은 위젯까지 갱신이 멈췄다. 이제 위치마다 **보고 있는 위젯 수**를 세고
//! 다음에 받아올 시각을 따로 둔다. 시각은 호출하는 쪽이 넘긴다(테스트에서 시계를 안 쓴다).

use std::time::{Duration, Instant};

/// 같은 위치로 보는 거리 — 설정에 저장된 같은 숫자가 오므로 사실상 같은 값이다.
const SAME: f64 = 1e-6;

#[derive(Debug, Clone)]
struct Entry {
    lat: f64,
    lon: f64,
    /// 이 위치를 보고 있는 위젯 수
    refs: u32,
    /// 이 시각이 지나면 받아온다
    due: Instant,
}

#[derive(Debug, Default)]
pub struct Places {
    list: Vec<Entry>,
}

impl Places {
    pub const fn new() -> Self {
        Self { list: Vec::new() }
    }

    fn find(&mut self, lat: f64, lon: f64) -> Option<&mut Entry> {
        self.list.iter_mut().find(|e| (e.lat - lat).abs() < SAME && (e.lon - lon).abs() < SAME)
    }

    /// 위젯 하나가 이 위치를 보기 시작했다. 곧바로 받아오게 한다 — 새 위젯이 15분을 기다리지 않게.
    pub fn acquire(&mut self, lat: f64, lon: f64, now: Instant) {
        match self.find(lat, lon) {
            Some(e) => {
                e.refs += 1;
                e.due = now;
            }
            None => self.list.push(Entry { lat, lon, refs: 1, due: now }),
        }
    }

    /// 위젯 하나가 이 위치를 그만 본다. 아무도 안 보면 목록에서 뺀다. 모르는 위치는 무시한다.
    pub fn release(&mut self, lat: f64, lon: f64) {
        if let Some(e) = self.find(lat, lon) {
            e.refs = e.refs.saturating_sub(1);
        }
        self.list.retain(|e| e.refs > 0);
    }

    /// 지금 받아올 위치 하나 (가장 오래 기다린 것). 없으면 None.
    pub fn next_due(&self, now: Instant) -> Option<(f64, f64)> {
        self.list.iter().filter(|e| e.due <= now).min_by_key(|e| e.due).map(|e| (e.lat, e.lon))
    }

    /// 받아왔다 — 다음 시각을 정한다. 그 사이 위젯이 다 빠졌으면 아무것도 안 한다.
    pub fn schedule(&mut self, lat: f64, lon: f64, after: Duration, now: Instant) {
        if let Some(e) = self.find(lat, lon) {
            e.due = now + after;
        }
    }

    #[cfg(test)]
    pub fn is_empty(&self) -> bool {
        self.list.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const POLL: Duration = Duration::from_secs(900);

    #[test]
    fn two_cities_are_both_fetched() {
        // Arrange
        let t0 = Instant::now();
        let mut p = Places::default();
        p.acquire(37.5, 127.0, t0);
        p.acquire(35.1, 129.0, t0);
        // Act: 하나를 받아오고 다음 차례를 묻는다
        let first = p.next_due(t0).unwrap();
        p.schedule(first.0, first.1, POLL, t0);
        let second = p.next_due(t0).unwrap();
        // Assert
        assert_ne!(first, second);
        p.schedule(second.0, second.1, POLL, t0);
        assert_eq!(p.next_due(t0), None);
        assert!(p.next_due(t0 + POLL).is_some());
    }

    #[test]
    fn removing_one_widget_keeps_the_other_city_alive() {
        let t0 = Instant::now();
        let mut p = Places::default();
        p.acquire(37.5, 127.0, t0);
        p.acquire(35.1, 129.0, t0);
        p.release(35.1, 129.0);
        assert_eq!(p.next_due(t0), Some((37.5, 127.0)));
    }

    #[test]
    fn same_city_in_two_widgets_is_counted_and_fetched_once() {
        let t0 = Instant::now();
        let mut p = Places::default();
        p.acquire(37.5, 127.0, t0);
        p.acquire(37.5, 127.0, t0);
        p.schedule(37.5, 127.0, POLL, t0);
        assert_eq!(p.next_due(t0), None, "한 번 받으면 둘 다 본다");
        p.release(37.5, 127.0);
        assert!(!p.is_empty(), "하나가 남아 있다");
        p.release(37.5, 127.0);
        assert!(p.is_empty());
    }

    #[test]
    fn a_new_widget_for_a_known_city_fetches_right_away() {
        let t0 = Instant::now();
        let mut p = Places::default();
        p.acquire(37.5, 127.0, t0);
        p.schedule(37.5, 127.0, POLL, t0);
        let t1 = t0 + Duration::from_secs(10);
        p.acquire(37.5, 127.0, t1);
        assert_eq!(p.next_due(t1), Some((37.5, 127.0)));
    }

    #[test]
    fn releasing_an_unknown_city_or_twice_is_harmless() {
        let t0 = Instant::now();
        let mut p = Places::default();
        p.release(1.0, 2.0);
        p.acquire(37.5, 127.0, t0);
        p.release(37.5, 127.0);
        p.release(37.5, 127.0);
        assert!(p.is_empty());
        // 다 빠진 뒤 schedule 이 와도(받아오는 중에 위젯을 지움) 되살리지 않는다
        p.schedule(37.5, 127.0, POLL, t0);
        assert!(p.is_empty());
    }
}
