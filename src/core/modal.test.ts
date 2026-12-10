import { describe, expect, it } from "vitest";
import { FOCUSABLE, nextFocusIndex } from "./modal";

describe("nextFocusIndex (포커스 가두기)", () => {
  it("moves forward and wraps from the last to the first", () => {
    expect(nextFocusIndex(3, 0, false)).toBe(1);
    expect(nextFocusIndex(3, 2, false)).toBe(0);
  });

  it("moves backward and wraps from the first to the last", () => {
    expect(nextFocusIndex(3, 1, true)).toBe(0);
    expect(nextFocusIndex(3, 0, true)).toBe(2);
  });

  it("enters the dialog when focus is outside it", () => {
    expect(nextFocusIndex(3, -1, false)).toBe(0);
    expect(nextFocusIndex(3, -1, true)).toBe(2);
  });

  it("stays put with a single item", () => {
    expect(nextFocusIndex(1, 0, false)).toBe(0);
    expect(nextFocusIndex(1, 0, true)).toBe(0);
  });

  it("returns -1 when there is nothing to focus", () => {
    expect(nextFocusIndex(0, -1, false)).toBe(-1);
  });
});

describe("FOCUSABLE", () => {
  it("tabindex=-1 인 요소(고르지 않은 탭)는 Tab 순서에서 뺀다", () => {
    // Arrange
    const parts = FOCUSABLE.split(", ");
    // Assert — 모든 선택자가 -1 을 제외해야 버튼·링크도 빠진다
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) expect(p).toContain(':not([tabindex="-1"])');
  });
});
