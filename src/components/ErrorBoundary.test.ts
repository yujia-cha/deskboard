import { describe, expect, it } from "vitest";
import { changed } from "./ErrorBoundary";

describe("changed (오류 위젯을 다시 그려 볼 때)", () => {
  it("is false for the same values", () => {
    const s = { a: 1 };
    expect(changed([s, 1], [s, 1])).toBe(false);
  });

  it("compares by identity — a new settings object counts as a change", () => {
    expect(changed([{ a: 1 }], [{ a: 1 }])).toBe(true);
  });

  it("is true when the length differs", () => {
    expect(changed([1], [1, 2])).toBe(true);
  });

  it("treats NaN as equal to itself", () => {
    expect(changed([NaN], [NaN])).toBe(false);
  });
});
