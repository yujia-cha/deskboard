import { describe, expect, it } from "vitest";
import { ago, chipState, googleNotice, isGoogle, looksLikeClientId, mergeEvents, whenLabel, type GcalList, type GcalStatus } from "./google";
import type { SpanEvent } from "./span";

const status = (o: Partial<GcalStatus> = {}): GcalStatus => ({
  client_id: "x.apps.googleusercontent.com", has_secret: true, connected: true, login_in_progress: false,
  account: "me@gmail.com", error: null, last_sync: null, ...o,
});
const list = (o: Partial<GcalList> = {}): GcalList => ({ events: [], stale: false, error: null, fetched_at: 1_000_000, ...o });
const ev = (o: Partial<SpanEvent> = {}): SpanEvent => ({
  id: "1", title: "t", starts_at: "2026-12-15", ends_at: "2026-12-15", all_day: true, color: "", note: "", ...o,
});
const NOW = 1_000_000 * 1000;

describe("chipState", () => {
  it("is off before connecting and while status is unknown", () => {
    expect(chipState(null, null, false)).toBe("off");
    expect(chipState(status({ connected: false }), null, false)).toBe("off");
  });

  it("warns when the connection expired even though nothing is connected", () => {
    // Arrange
    const s = status({ connected: false, error: "구글 연결이 만료됐어요" });
    // Act
    const state = chipState(s, null, false);
    // Assert
    expect(state).toBe("warn");
  });

  it("warns on a failed read, and is busy while signing in or loading", () => {
    expect(chipState(status(), list({ error: "인터넷에 연결할 수 없어요" }), false)).toBe("warn");
    expect(chipState(status({ connected: false, login_in_progress: true }), null, false)).toBe("busy");
    expect(chipState(status(), list(), true)).toBe("busy");
    expect(chipState(status(), list(), false)).toBe("ok");
  });
});

describe("ago", () => {
  it.each([
    [0, "방금"], [59, "방금"], [60, "1분 전"], [59 * 60, "59분 전"], [60 * 60, "1시간 전"], [25 * 3600, "1일 전"],
  ])("%i 초 전 → %s", (sec, want) => {
    expect(ago(1_000_000 - sec, NOW)).toBe(want);
  });

  it("treats a time in the future (clock went back) as just now", () => {
    expect(ago(1_000_000 + 600, NOW)).toBe("방금");
  });
});

describe("googleNotice", () => {
  it("says nothing when all is well or when never connected", () => {
    expect(googleNotice(status(), list(), NOW)).toBeNull();
    expect(googleNotice(status({ connected: false }), null, NOW)).toBeNull();
    expect(googleNotice(null, null, NOW)).toBeNull();
  });

  it("asks to reconnect when the connection expired", () => {
    const n = googleNotice(status({ connected: false, error: "구글 연결이 만료됐어요. 다시 연결해 주세요" }), null, NOW);
    expect(n).toEqual({ text: "구글 연결이 만료됐어요. 다시 연결해 주세요", action: "reconnect" });
  });

  it("does not nag about an old error while a new sign-in is under way", () => {
    expect(googleNotice(status({ connected: false, login_in_progress: true, error: "x" }), null, NOW)).toBeNull();
  });

  it("offers a retry when offline and says how old the shown data is", () => {
    // Arrange
    const l = list({ error: "인터넷에 연결할 수 없어요", stale: true, fetched_at: 1_000_000 - 12 * 60 });
    // Act
    const n = googleNotice(status(), l, NOW);
    // Assert
    expect(n?.action).toBe("retry");
    expect(n?.text).toBe("구글 일정을 못 불러왔어요: 인터넷에 연결할 수 없어요 (12분 전 데이터 표시 중)");
  });

  it("does not mention old data when there is none", () => {
    const n = googleNotice(status(), list({ error: "e", fetched_at: null }), NOW);
    expect(n?.text).toBe("구글 일정을 못 불러왔어요: e");
  });
});

describe("mergeEvents", () => {
  it("puts local events first and leaves google out when hidden or empty", () => {
    // Arrange
    const local = [ev({ id: "a" })];
    const google = [ev({ id: "g:c:1", source: "google" })];
    // Act / Assert
    expect(mergeEvents(local, google, true).map((e) => e.id)).toEqual(["a", "g:c:1"]);
    expect(mergeEvents(local, google, false)).toBe(local);
    expect(mergeEvents(local, undefined, true)).toBe(local);
  });
});

describe("whenLabel", () => {
  it("formats one-day, multi-day and timed events", () => {
    expect(whenLabel(ev())).toBe("12월 15일 (화) 종일");
    expect(whenLabel(ev({ ends_at: "2026-12-17" }))).toBe("12월 15일 (화) ~ 12월 17일 (목)");
    expect(whenLabel(ev({ all_day: false, starts_at: "2026-12-15T10:00", ends_at: "2026-12-15T11:30" }))).toBe("12월 15일 (화) 10:00 ~ 11:30");
    expect(whenLabel(ev({ all_day: false, starts_at: "2026-12-15T23:00", ends_at: "2026-12-16T01:00" }))).toBe("12월 15일 (화) 23:00 ~ 12월 16일 (수) 01:00");
  });
});

describe("isGoogle / looksLikeClientId", () => {
  it("tells google events apart", () => {
    expect(isGoogle(ev({ source: "google" }))).toBe(true);
    expect(isGoogle(ev())).toBe(false);
  });

  it("accepts only desktop client ids", () => {
    expect(looksLikeClientId(" 123-abc.apps.googleusercontent.com ")).toBe(true);
    expect(looksLikeClientId("123-abc")).toBe(false);
    expect(looksLikeClientId("")).toBe(false);
    expect(looksLikeClientId("evil.com/x.apps.googleusercontent.com")).toBe(false);
  });
});
