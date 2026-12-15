import { describe, expect, it } from "vitest";
import { tallest } from "./useEqualHeights";

describe("tallest", () => {
  it("묶음마다 첫 자식 위 ~ 마지막 자식 아래 높이 중 가장 큰 값", () => {
    // Arrange: 한 줄 라벨(16px) / 줄바꿈된 라벨 + 리셋 줄(48px)
    const blocks = [
      [{ top: 100, bottom: 116 }],
      [{ top: 100, bottom: 132 }, { top: 132, bottom: 148 }],
    ];
    // Act
    const h = tallest(blocks);
    // Assert
    expect(h).toBe(48);
  });

  it("빈 묶음은 건너뛰고, 묶음이 없으면 0", () => {
    expect(tallest([[], [{ top: 0, bottom: 10 }]])).toBe(10);
    expect(tallest([])).toBe(0);
  });

  it("소수 높이는 올림 — 내림하면 마지막 줄이 1px 잘린다", () => {
    expect(tallest([[{ top: 0, bottom: 20.2 }]])).toBe(21);
  });
});
