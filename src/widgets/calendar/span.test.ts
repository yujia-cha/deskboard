import { describe, expect, it } from "vitest";
import {
  dragRange, eventDays, eventsOnDay, layoutWeek, moveStart, msUntilMidnight, nudgeEnd, spanLabel, spanLength,
  validateEvent, type SpanEvent,
} from "./span";

let n = 0;
const ev = (starts_at: string, ends_at: string, all_day = true, title = `e${++n}`): SpanEvent =>
  ({ id: title, title, starts_at, ends_at, all_day, color: "", note: "" });

describe("eventDays / spanLength", () => {
  it("종일 일정의 종료일은 그날 포함", () => {
    expect(spanLength(ev("2026-12-11", "2026-12-15"))).toBe(5);
  });
  it("같은 날 시작·종료는 하루", () => {
    expect(spanLength(ev("2026-12-11T09:00", "2026-12-11T10:00", false))).toBe(1);
    expect(spanLength(ev("2026-12-11", "2026-12-11"))).toBe(1);
  });
  it("다음날 0시에 끝나는 시간 일정은 그 날을 걸치지 않는다", () => {
    expect(eventDays(ev("2026-12-11T22:00", "2026-12-12T00:00", false))).toEqual({ start: "2026-12-11", end: "2026-12-11" });
  });
  it("밤샘 시간 일정은 이틀", () => {
    expect(spanLength(ev("2026-12-11T22:00", "2026-12-12T02:00", false))).toBe(2);
  });
  it("월 경계·윤년 2월을 넘는다", () => {
    expect(spanLength(ev("2028-02-28", "2028-03-01"))).toBe(3); // 2028 은 윤년
    expect(spanLength(ev("2027-02-28", "2027-03-01"))).toBe(2);
    expect(spanLength(ev("2026-12-30", "2027-01-02"))).toBe(4);
  });
  it("종료가 시작보다 앞선 잘못된 값도 하루로 그린다", () => {
    expect(eventDays(ev("2026-12-11", "2026-12-09"))).toEqual({ start: "2026-12-11", end: "2026-12-11" });
  });
});

describe("eventsOnDay", () => {
  it("지난달에 시작한 일정도 이번 달 날짜에 잡힌다", () => {
    const long = ev("2026-11-28", "2026-12-03");
    expect(eventsOnDay([long], "2026-12-01")).toEqual([long]);
    expect(eventsOnDay([long], "2026-12-04")).toEqual([]);
  });
  it("여러 날 → 종일 → 시간 순으로 정렬한다", () => {
    const timed = ev("2026-12-14T08:00", "2026-12-14T09:00", false, "timed");
    const allDay = ev("2026-12-14", "2026-12-14", true, "allday");
    const multi = ev("2026-12-11", "2026-12-15", true, "multi");
    expect(eventsOnDay([timed, allDay, multi], "2026-12-14").map((e) => e.title)).toEqual(["multi", "allday", "timed"]);
  });
});

describe("spanLabel", () => {
  it("며칠 중 며칠째와 기간을 보여 준다", () => {
    expect(spanLabel(ev("2026-12-11", "2026-12-15"), "2026-12-14")).toBe("5일 중 4일째 · 12/11~12/15");
  });
  it("하루짜리는 null", () => {
    expect(spanLabel(ev("2026-12-11", "2026-12-11"), "2026-12-11")).toBeNull();
  });
});

describe("layoutWeek", () => {
  const week = "2026-12-13"; // 일요일 시작 주: 12/13~12/19

  it("주 경계를 넘는 일정은 잘리고 ◂ ▸ 표시가 붙는다", () => {
    // Arrange
    const trip = ev("2026-12-11", "2026-12-15");
    // Act
    const { segments } = layoutWeek([trip], week, 3);
    // Assert
    expect(segments).toEqual([{ ev: trip, col: 0, span: 3, lane: 0, fromPrev: true, toNext: false }]);
  });

  it("주 전체를 덮고 양쪽으로 이어지는 일정", () => {
    const { segments } = layoutWeek([ev("2026-12-01", "2026-12-31")], week, 3);
    expect(segments[0]).toMatchObject({ col: 0, span: 7, fromPrev: true, toNext: true });
  });

  it("토요일에 시작해 다음 주로 이어지는 일정", () => {
    const { segments } = layoutWeek([ev("2026-12-19", "2026-12-20")], week, 3);
    expect(segments[0]).toMatchObject({ col: 6, span: 1, fromPrev: false, toNext: true });
  });

  it("주에 걸치지 않은 일정은 빠진다", () => {
    expect(layoutWeek([ev("2026-12-20", "2026-12-22"), ev("2026-12-10", "2026-12-12")], week, 3).segments).toEqual([]);
  });

  it("겹치면 다른 줄로, 안 겹치면 같은 줄을 다시 쓴다", () => {
    // Arrange
    const a = ev("2026-12-14", "2026-12-16", true, "a");
    const b = ev("2026-12-15", "2026-12-15", true, "b");
    const c = ev("2026-12-17", "2026-12-18", true, "c");
    // Act
    const lanes = Object.fromEntries(layoutWeek([c, b, a], week, 3).segments.map((s) => [s.ev.title, s.lane]));
    // Assert
    expect(lanes).toEqual({ a: 0, b: 1, c: 0 });
  });

  it("같은 날 시작하면 긴 것이 위 줄", () => {
    const short = ev("2026-12-14", "2026-12-14", true, "short");
    const long = ev("2026-12-14", "2026-12-17", true, "long");
    const lanes = Object.fromEntries(layoutWeek([short, long], week, 3).segments.map((s) => [s.ev.title, s.lane]));
    expect(lanes).toEqual({ long: 0, short: 1 });
  });

  it("줄이 모자라면 그리지 않고 걸친 칸마다 +N 을 센다", () => {
    // Arrange
    const evs = [ev("2026-12-14", "2026-12-15"), ev("2026-12-14", "2026-12-14"), ev("2026-12-14", "2026-12-15")];
    // Act
    const { segments, hidden } = layoutWeek(evs, week, 1);
    // Assert
    expect(segments).toHaveLength(1);
    expect(hidden).toEqual([0, 2, 1, 0, 0, 0, 0]);
  });

  it("줄이 0개면 모두 +N", () => {
    const { segments, hidden } = layoutWeek([ev("2026-12-13", "2026-12-13")], week, 0);
    expect(segments).toEqual([]);
    expect(hidden[0]).toBe(1);
  });
});

describe("dragRange", () => {
  it("거꾸로 끌어도 이른 날이 시작", () => {
    expect(dragRange("2026-12-24", "2026-12-22")).toEqual({ start: "2026-12-22", end: "2026-12-24" });
  });
  it("제자리면 하루", () => {
    expect(dragRange("2026-12-22", "2026-12-22")).toEqual({ start: "2026-12-22", end: "2026-12-22" });
  });
});

describe("validateEvent", () => {
  it("종료가 시작보다 빠르면 막는다", () => {
    expect(validateEvent({ title: "x", starts_at: "2026-12-15", ends_at: "2026-12-14" })).toMatch(/종료/);
  });
  it("같은 시각 시작·종료는 허용", () => {
    expect(validateEvent({ title: "x", starts_at: "2026-12-15T09:00", ends_at: "2026-12-15T09:00" })).toBeNull();
  });
  it("빈 제목·빈 날짜를 막는다", () => {
    expect(validateEvent({ title: "  ", starts_at: "2026-12-15", ends_at: "2026-12-15" })).toMatch(/제목/);
    expect(validateEvent({ title: "x", starts_at: "", ends_at: "2026-12-15" })).toMatch(/시작/);
  });
});

describe("moveStart / nudgeEnd", () => {
  it("시작을 옮기면 기간을 지킨 채 종료도 옮긴다 (월 경계)", () => {
    const moved = moveStart(ev("2026-12-11", "2026-12-15"), "2026-12-29");
    expect(moved).toMatchObject({ starts_at: "2026-12-29", ends_at: "2027-01-02" });
  });
  it("시간 일정은 시각을 지킨다", () => {
    const moved = moveStart(ev("2026-12-11T22:00", "2026-12-12T02:00", false), "2026-12-13T22:00");
    expect(moved.ends_at).toBe("2026-12-14T02:00");
  });
  it("시간 일정의 시작 시각만 바꾸면 길이(1시간)를 지킨다", () => {
    const moved = moveStart(ev("2026-12-11T09:00", "2026-12-11T10:00", false), "2026-12-11T15:00");
    expect(moved.ends_at).toBe("2026-12-11T16:00");
  });
  it("길이를 지키다 자정·월말을 넘으면 날짜도 넘어간다", () => {
    const moved = moveStart(ev("2026-12-11T09:00", "2026-12-11T10:30", false), "2026-12-31T23:30");
    expect(moved.ends_at).toBe("2027-01-01T01:00");
  });
  it("길이 0 인 일정은 0 으로 남는다", () => {
    expect(moveStart(ev("2026-12-11T09:00", "2026-12-11T09:00", false), "2026-12-11T11:00").ends_at).toBe("2026-12-11T11:00");
  });
  it("+1일 / −1일, 시작보다 앞으로는 가지 않는다", () => {
    const one = ev("2026-12-11", "2026-12-11");
    expect(nudgeEnd(one, 1).ends_at).toBe("2026-12-12");
    expect(nudgeEnd(one, -1)).toBe(one);
    expect(nudgeEnd(ev("2026-12-11", "2026-12-12"), -1).ends_at).toBe("2026-12-11");
  });
});

describe("msUntilMidnight", () => {
  it("자정 직전·직후", () => {
    expect(msUntilMidnight(new Date(2026, 11, 31, 23, 59, 59, 0))).toBe(1000);
    expect(msUntilMidnight(new Date(2026, 11, 10, 0, 0, 0, 0))).toBe(24 * 3600 * 1000);
  });
});
