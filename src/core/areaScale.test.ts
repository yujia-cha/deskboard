import { describe, expect, it } from "vitest";
import { areaScale } from "./settings";

describe("areaScale", () => {
  it("기본 크기면 1", () => {
    // Arrange
    const [w, h] = [300, 150];
    // Act
    const s = areaScale(w, h, 300, 150);
    // Assert
    expect(s).toBe(1);
  });

  it("가로·세로를 모두 두 배로 하면 2", () => {
    expect(areaScale(600, 300, 300, 150)).toBe(2);
  });

  it("비율이 달라도 넓이가 같으면 1 — 짧은 쪽에 끌려 작아지지 않는다", () => {
    // Arrange: 300x150 과 같은 넓이의 정사각형(≈212x212)
    const side = Math.sqrt(300 * 150);
    // Act
    const s = areaScale(side, side, 300, 150);
    // Assert: 예전 방식(작은 쪽 비율)이면 0.71
    expect(s).toBe(1);
  });

  it("한쪽만 늘리면 늘린 비율의 제곱근", () => {
    expect(areaScale(300, 600, 300, 150)).toBe(2);
    expect(areaScale(300, 300, 300, 150)).toBe(1.41);
  });

  it("아주 작으면 0.6, 아주 크면 2.5 에서 멈춘다", () => {
    expect(areaScale(10, 10, 300, 150)).toBe(0.6);
    expect(areaScale(3000, 3000, 300, 150)).toBe(2.5);
  });

  it("크기가 0 이나 음수여도 하한을 준다", () => {
    expect(areaScale(0, 150, 300, 150)).toBe(0.6);
    expect(areaScale(-5, 150, 300, 150)).toBe(0.6);
  });

  it("기본 크기가 0 이면 위젯 정의 버그로 보고 던진다", () => {
    expect(() => areaScale(100, 100, 0, 150)).toThrow();
  });
});
