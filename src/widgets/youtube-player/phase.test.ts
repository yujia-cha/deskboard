import { describe, expect, it } from "vitest";
import { playerPhase, startsRunning } from "./phase";

describe("playerPhase", () => {
  it("is off while not started, even when covered", () => {
    // Arrange / Act / Assert
    expect(playerPhase(false, false)).toBe("off");
    expect(playerPhase(false, true)).toBe("off");
  });
  it("hides a running player while something covers it", () => {
    expect(playerPhase(true, true)).toBe("hidden");
  });
  it("shows a running player when nothing covers it", () => {
    expect(playerPhase(true, false)).toBe("on");
  });
});

describe("startsRunning", () => {
  it("starts only when the setting is exactly true", () => {
    // Arrange
    const values: unknown[] = [true, false, undefined, null, "true", 1];
    // Act
    const result = values.map(startsRunning);
    // Assert — 옛 저장값(키 없음)·잘못된 값은 꺼진 채로
    expect(result).toEqual([true, false, false, false, false, false]);
  });
});
