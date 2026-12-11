import { describe, expect, it } from "vitest";
import { carrySeriesDates, dragEvent, toSeries, type SpanEvent } from "./span";

const series: SpanEvent = {
  id: "s", title: "주간 회의", starts_at: "2026-12-04T10:00", ends_at: "2026-12-04T11:00", all_day: false, color: "", note: "",
  repeat: "weekly", repeat_until: "2026-12-25", repeat_except: "2026-12-11",
};
const occ = (day: string): SpanEvent => ({
  ...series, starts_at: `${day}T10:00`, ends_at: `${day}T11:00`, series_starts_at: series.starts_at, series_ends_at: series.ends_at,
});

describe("반복을 '모든 반복'으로 옮기면 빠진 회차·끝나는 날도 따라간다", () => {
  it("막대를 하루 끌면 빠진 회차(12/11→12/12)와 끝나는 날(12/25→12/26)도 하루", () => {
    // Act
    const moved = dragEvent(occ("2026-12-18"), "move", "2026-12-18", "2026-12-19");
    // Assert
    expect(moved.starts_at).toBe("2026-12-05T10:00");
    expect(moved.repeat_except).toBe("2026-12-12");
    expect(moved.repeat_until).toBe("2026-12-26");
  });

  it("편집기에서 시작일을 바꿔 '모든 반복' 에 적용해도 같다 (뒤로 −2일, 여러 날짜)", () => {
    const o = { ...occ("2026-12-18"), repeat_except: "2026-12-11,2026-12-25" };
    const edited = { ...o, starts_at: "2026-12-16T10:00", ends_at: "2026-12-16T11:00" };
    const next = toSeries(o, edited);
    expect(next.starts_at).toBe("2026-12-02T10:00");
    expect(next.repeat_except).toBe("2026-12-09,2026-12-23");
    expect(next.repeat_until).toBe("2026-12-23");
  });

  it("월말을 넘는 이동도 날짜 계산이 맞다", () => {
    const o = { ...occ("2026-12-25"), repeat_except: "2026-12-31", repeat_until: "2027-01-01" };
    const moved = dragEvent(o, "move", "2026-12-25", "2026-12-27");
    expect(moved.repeat_except).toBe("2027-01-02");
    expect(moved.repeat_until).toBe("2027-01-03");
  });

  it("사용자가 직접 바꾼 끝나는 날은 건드리지 않는다", () => {
    const o = occ("2026-12-18");
    const edited = { ...o, starts_at: "2026-12-19T10:00", ends_at: "2026-12-19T11:00", repeat_until: "2027-03-01" };
    expect(toSeries(o, edited).repeat_until).toBe("2027-03-01");
  });

  it("날짜를 안 옮기면(제목만 수정·끝 끌기 0일) 그대로", () => {
    const o = occ("2026-12-18");
    expect(toSeries(o, { ...o, title: "새 제목" }).repeat_except).toBe("2026-12-11");
    expect(dragEvent(o, "end", "2026-12-18", "2026-12-18").repeat_until).toBe("2026-12-25");
  });

  it("끝만 늘리면 시작이 그대로라 날짜 목록도 그대로", () => {
    const multi = { ...occ("2026-12-18"), ends_at: "2026-12-19T11:00" };
    const r = dragEvent(multi, "end", "2026-12-19", "2026-12-20");
    expect(r.repeat_except).toBe("2026-12-11");
  });

  it("반복이 아니거나 빠진 회차·끝나는 날이 비어 있으면 아무것도 더하지 않는다", () => {
    const plain = { ...series, repeat: "", repeat_except: "", repeat_until: "" };
    expect(carrySeriesDates(plain, { ...plain, starts_at: "2026-12-09T10:00" })).toMatchObject({ repeat_except: "", repeat_until: "" });
    const bare = { ...series, repeat_except: "", repeat_until: "" };
    expect(carrySeriesDates(bare, { ...bare, starts_at: "2026-12-09T10:00" })).toMatchObject({ repeat_except: "", repeat_until: "" });
  });
});
