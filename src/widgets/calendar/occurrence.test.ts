import { describe, expect, it } from "vitest";
import { addExcept, detachOccurrence, isOccurrence, toSeries, type SpanEvent } from "./span";

const base: SpanEvent = {
  id: "s1", title: "주간 회의", starts_at: "2026-12-01T10:00", ends_at: "2026-12-01T11:00",
  all_day: false, color: "#7c9cff", note: "", repeat: "weekly", repeat_until: "", remind_min: -1,
};
/** 3번째 회차 (12/15) */
const occ: SpanEvent = { ...base, starts_at: "2026-12-15T10:00", ends_at: "2026-12-15T11:00", series_starts_at: base.starts_at, series_ends_at: base.ends_at };

describe("isOccurrence", () => {
  it("반복 회차만 참", () => {
    expect(isOccurrence(occ)).toBe(true);
    expect(isOccurrence(base)).toBe(false); // 원본 자체(회차 정보 없음)
    expect(isOccurrence({ ...occ, repeat: "" })).toBe(false);
  });
});

describe("addExcept", () => {
  it("빈 목록에 더한다", () => expect(addExcept("", "2026-12-15T10:00")).toBe("2026-12-15"));
  it("undefined 도 빈 목록으로 본다", () => expect(addExcept(undefined, "2026-12-15")).toBe("2026-12-15"));
  it("정렬하고 중복을 없앤다", () => {
    expect(addExcept("2026-12-22, 2026-12-08", "2026-12-15")).toBe("2026-12-08,2026-12-15,2026-12-22");
    expect(addExcept("2026-12-15", "2026-12-15")).toBe("2026-12-15");
  });
});

describe("toSeries", () => {
  it("회차를 하루 늦추면 원본도 하루 늦춘다", () => {
    // Arrange
    const edited = { ...occ, title: "회의(변경)", starts_at: "2026-12-16T10:00", ends_at: "2026-12-16T11:30" };
    // Act
    const s = toSeries(occ, edited);
    // Assert
    expect(s).toMatchObject({ title: "회의(변경)", starts_at: "2026-12-02T10:00", ends_at: "2026-12-02T11:30" });
    expect(s.series_starts_at).toBeUndefined();
  });
  it("날짜를 안 바꾸면 원본 날짜 그대로", () => {
    const s = toSeries(occ, { ...occ, color: "#58d68d" });
    expect(s).toMatchObject({ starts_at: base.starts_at, ends_at: base.ends_at, color: "#58d68d" });
  });
  it("종일 일정(날짜만)도 되돌린다", () => {
    const o = { ...occ, all_day: true, starts_at: "2026-12-15", ends_at: "2026-12-16", series_starts_at: "2026-12-01", series_ends_at: "2026-12-02" };
    expect(toSeries(o, o)).toMatchObject({ starts_at: "2026-12-01", ends_at: "2026-12-02" });
  });
  it("회차가 아니면 고친 값 그대로", () => {
    const e = { ...base, title: "x" };
    expect(toSeries(e, e)).toEqual(e);
  });
});

describe("detachOccurrence", () => {
  it("원본엔 원래 날짜를 빼고, 고친 값은 반복 없는 새 일정", () => {
    // Arrange — 회차를 다른 날로 옮겨 고쳤다
    const edited = { ...occ, title: "옮긴 회의", starts_at: "2026-12-17T15:00", ends_at: "2026-12-17T16:00" };
    // Act
    const { series, single } = detachOccurrence(occ, edited);
    // Assert
    expect(series).toMatchObject({ id: "s1", starts_at: base.starts_at, repeat: "weekly", repeat_except: "2026-12-15" });
    expect(series.series_starts_at).toBeUndefined();
    expect(single).toMatchObject({ id: "", repeat: "", repeat_until: "", repeat_except: "", title: "옮긴 회의", starts_at: "2026-12-17T15:00" });
    expect(single.series_starts_at).toBeUndefined();
  });
  it("이미 빠진 회차가 있으면 이어 붙인다", () => {
    const o = { ...occ, repeat_except: "2026-12-08" };
    expect(detachOccurrence(o, o).series.repeat_except).toBe("2026-12-08,2026-12-15");
  });
});
