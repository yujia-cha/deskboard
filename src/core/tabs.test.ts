import { describe, expect, it } from "vitest";
import { nextTabIndex } from "./tabs";

describe("nextTabIndex (설정 탭 키보드 이동)", () => {
  it("→ 는 다음 탭, 마지막에서는 처음으로 돈다", () => {
    // Arrange
    const count = 4;
    // Act · Assert
    expect(nextTabIndex(count, 1, "ArrowRight")).toBe(2);
    expect(nextTabIndex(count, 3, "ArrowRight")).toBe(0);
  });

  it("← 는 이전 탭, 처음에서는 마지막으로 돈다", () => {
    expect(nextTabIndex(4, 2, "ArrowLeft")).toBe(1);
    expect(nextTabIndex(4, 0, "ArrowLeft")).toBe(3);
  });

  it("Home/End 는 양 끝", () => {
    expect(nextTabIndex(4, 2, "Home")).toBe(0);
    expect(nextTabIndex(4, 0, "End")).toBe(3);
  });

  it("다른 키는 무시한다", () => {
    expect(nextTabIndex(4, 1, "Enter")).toBe(-1);
    expect(nextTabIndex(4, 1, "ArrowDown")).toBe(-1);
  });

  it("탭이 없으면 -1, 하나면 제자리", () => {
    expect(nextTabIndex(0, 0, "ArrowRight")).toBe(-1);
    expect(nextTabIndex(1, 0, "ArrowRight")).toBe(0);
  });

  it("현재 위치가 범위를 벗어나면 처음 탭 기준으로 본다", () => {
    expect(nextTabIndex(4, -1, "ArrowRight")).toBe(1);
    expect(nextTabIndex(4, 9, "ArrowLeft")).toBe(3);
  });
});
