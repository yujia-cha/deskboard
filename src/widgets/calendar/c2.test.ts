import { describe, expect, it } from "vitest";
import { agenda, dragEvent, occKey, seriesOf, type SpanEvent } from "./span";

const ev = (title: string, starts_at: string, ends_at: string, extra: Partial<SpanEvent> = {}): SpanEvent =>
  ({ id: title, title, starts_at, ends_at, all_day: !starts_at.includes("T"), color: "", note: "", ...extra });

describe("occKey / seriesOf (반복 회차)", () => {
  it("gives occurrences of one series distinct keys", () => {
    expect(occKey(ev("a", "2026-12-04", "2026-12-04"))).not.toBe(occKey(ev("a", "2026-12-11", "2026-12-11")));
  });

  it("maps an occurrence back to the stored series dates", () => {
    // Arrange
    const occ = ev("주말", "2026-12-11", "2026-12-13", { repeat: "weekly", series_starts_at: "2026-12-04", series_ends_at: "2026-12-06" });
    // Act
    const s = seriesOf(occ);
    // Assert
    expect([s.starts_at, s.ends_at]).toEqual(["2026-12-04", "2026-12-06"]);
    expect("series_starts_at" in s).toBe(false);
  });

  it("returns a plain event unchanged", () => {
    const e = ev("a", "2026-12-04", "2026-12-04");
    expect(seriesOf(e)).toBe(e);
  });
});

describe("dragEvent (막대 끌기)", () => {
  const trip = ev("여행", "2026-12-11", "2026-12-15");

  it("moves the whole span keeping its length", () => {
    const got = dragEvent(trip, "move", "2026-12-12", "2026-12-14");
    expect([got.starts_at, got.ends_at]).toEqual(["2026-12-13", "2026-12-17"]);
  });

  it("moves across a month boundary", () => {
    const got = dragEvent(trip, "move", "2026-12-11", "2027-01-01");
    expect([got.starts_at, got.ends_at]).toEqual(["2027-01-01", "2027-01-05"]);
  });

  it("extends and shrinks the end", () => {
    expect(dragEvent(trip, "end", "2026-12-15", "2026-12-18").ends_at).toBe("2026-12-18");
    expect(dragEvent(trip, "end", "2026-12-15", "2026-12-13").ends_at).toBe("2026-12-13");
  });

  it("never flips — dragging an end past the other stops at one day", () => {
    expect(dragEvent(trip, "end", "2026-12-15", "2026-12-01").ends_at).toBe("2026-12-11");
    const s = dragEvent(trip, "start", "2026-12-11", "2026-12-30");
    expect([s.starts_at, s.ends_at]).toEqual(["2026-12-15", "2026-12-15"]);
  });

  it("keeps the time of day of timed events", () => {
    const meet = ev("회의", "2026-12-11T14:00", "2026-12-11T15:00");
    const got = dragEvent(meet, "move", "2026-12-11", "2026-12-12");
    expect([got.starts_at, got.ends_at]).toEqual(["2026-12-12T14:00", "2026-12-12T15:00"]);
  });

  it("shifts a recurring series by the same number of days", () => {
    // Arrange: 12/11 회차(원본 12/4)를 하루 뒤로
    const occ = ev("주말", "2026-12-11", "2026-12-13", { repeat: "weekly", series_starts_at: "2026-12-04", series_ends_at: "2026-12-06" });
    // Act
    const got = dragEvent(occ, "move", "2026-12-11", "2026-12-12");
    // Assert
    expect([got.starts_at, got.ends_at]).toEqual(["2026-12-05", "2026-12-07"]);
  });

  it("dropping on the same day changes nothing", () => {
    const got = dragEvent(trip, "move", "2026-12-12", "2026-12-12");
    expect([got.starts_at, got.ends_at]).toEqual([trip.starts_at, trip.ends_at]);
  });
});

describe("agenda (다가오는 일정)", () => {
  const today = "2026-12-14";

  it("lists ongoing multi-day events first with days left", () => {
    // Arrange
    const list = [
      ev("회의", "2026-12-14T14:00", "2026-12-14T15:00"),
      ev("여행", "2026-12-11", "2026-12-16"),
      ev("마감", "2026-12-12", "2026-12-14"),
    ];
    // Act
    const got = agenda(list, today, 10).map((i) => `${i.ev.title}|${i.when}`);
    // Assert
    expect(got).toEqual(["여행|진행 중 · 2일 남음", "마감|진행 중 · 오늘까지", "회의|오늘 14:00"]);
  });

  it("drops past events and labels tomorrow and later dates", () => {
    const list = [
      ev("지난", "2026-12-01", "2026-12-02"),
      ev("내일", "2026-12-15", "2026-12-15"),
      ev("나중", "2026-12-17", "2026-12-19"),
    ];
    expect(agenda(list, today, 10).map((i) => i.when)).toEqual(["내일 종일", "12/17 (목) 3일"]);
  });

  it("respects the limit, including zero", () => {
    const list = [ev("a", "2026-12-15", "2026-12-15"), ev("b", "2026-12-16", "2026-12-16")];
    expect(agenda(list, today, 1)).toHaveLength(1);
    expect(agenda(list, today, 0)).toHaveLength(0);
  });
});
