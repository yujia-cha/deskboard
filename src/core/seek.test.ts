import { describe, expect, it } from "vitest";
import {
  displayPosition, formatTime, keepPending, KEY_STEP_MS, PENDING_TIMEOUT_MS, positionAt, positionFromKey,
  positionFromPointer, type Timeline,
} from "./seek";

const tl = (over: Partial<Timeline> = {}): Timeline => ({ positionMs: 30_000, durationMs: 200_000, playing: true, at: 7_000, ...over });

describe("positionAt", () => {
  it("adds the time since the measurement while playing", () => {
    // Arrange
    const t = tl();
    // Act
    const p = positionAt(t, 10_000);
    // Assert
    expect(p).toBe(33_000);
  });

  it("does not move while paused or when the measurement time is unknown", () => {
    expect(positionAt(tl({ playing: false }), 99_999)).toBe(30_000);
    expect(positionAt(tl({ at: 0 }), 99_999)).toBe(30_000);
  });

  it("clamps to [0, duration] even with clock skew", () => {
    expect(positionAt(tl({ positionMs: 8_000, durationMs: 9_000, at: 1 }), 50_000)).toBe(9_000);
    expect(positionAt(tl({ positionMs: -500, at: 2_000 }), 1_000)).toBe(0);
    expect(positionAt(tl({ positionMs: 1_000, durationMs: 0, at: 1_000 }), 4_000)).toBe(4_000);
  });
});

describe("optimistic seek", () => {
  it("shows the clicked position immediately and keeps moving from there", () => {
    // Arrange: 30초 지점 재생 중에 120초를 눌렀다
    const server = tl({ at: 10_000 });
    const pending = { targetMs: 120_000, at: 10_000 };
    // Act / Assert
    expect(displayPosition(server, pending, 10_000)).toBe(120_000);
    expect(displayPosition(server, pending, 11_000)).toBe(121_000);
  });

  it("holds on while the app still reports the old position", () => {
    // Arrange: 0.5초 뒤 도착한 서버 값은 아직 옛 자리(30초 근처)
    const pending = { targetMs: 120_000, at: 10_000 };
    const stale = tl({ positionMs: 30_400, at: 10_400 });
    // Act / Assert
    expect(keepPending(stale, pending, 10_500)).toBe(true);
  });

  it("lets go once the app reports a position near the target", () => {
    const pending = { targetMs: 120_000, at: 10_000 };
    const moved = tl({ positionMs: 120_300, at: 10_600 });
    expect(keepPending(moved, pending, 10_700)).toBe(false);
  });

  it("lets go after the timeout even if the app ignored the seek", () => {
    const pending = { targetMs: 120_000, at: 10_000 };
    const stale = tl({ positionMs: 30_000, at: 10_000 });
    expect(keepPending(stale, pending, 10_000 + PENDING_TIMEOUT_MS)).toBe(true);
    expect(keepPending(stale, pending, 10_000 + PENDING_TIMEOUT_MS + 1)).toBe(false);
  });

  it("uses the server value when nothing is pending", () => {
    expect(displayPosition(tl(), null, 10_000)).toBe(33_000);
  });
});

describe("positionFromPointer", () => {
  it("maps x inside the bar to a position", () => {
    expect(positionFromPointer(150, 100, 200, 200_000)).toBe(50_000);
  });

  it("sticks to the ends outside the bar and handles empty sizes", () => {
    expect(positionFromPointer(50, 100, 200, 200_000)).toBe(0);
    expect(positionFromPointer(999, 100, 200, 200_000)).toBe(200_000);
    expect(positionFromPointer(150, 100, 0, 200_000)).toBe(0);
    expect(positionFromPointer(150, 100, 200, 0)).toBe(0);
  });
});

describe("positionFromKey", () => {
  it("steps by five seconds and clamps", () => {
    expect(positionFromKey("ArrowRight", 10_000, 200_000)).toBe(10_000 + KEY_STEP_MS);
    expect(positionFromKey("ArrowLeft", 2_000, 200_000)).toBe(0);
    expect(positionFromKey("ArrowUp", 198_000, 200_000)).toBe(200_000);
  });

  it("jumps with Home/End/Page keys and ignores others", () => {
    expect(positionFromKey("Home", 50_000, 200_000)).toBe(0);
    expect(positionFromKey("End", 50_000, 200_000)).toBe(200_000);
    expect(positionFromKey("PageUp", 50_000, 200_000)).toBe(70_000);
    expect(positionFromKey("Enter", 50_000, 200_000)).toBeNull();
  });
});

describe("formatTime", () => {
  it("formats minutes, hours and negatives", () => {
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(-3_000)).toBe("0:00");
    expect(formatTime(220_000)).toBe("3:40");
    expect(formatTime(3_725_000)).toBe("1:02:05");
  });
});
