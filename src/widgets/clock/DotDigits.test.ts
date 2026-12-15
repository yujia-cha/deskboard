import { describe, expect, it } from "vitest";
import { GLYPHS, GLYPH_ROWS, fitCell, layoutDigits } from "./DotDigits";

describe("dot glyphs", () => {
  it("every glyph has 7 rows of equal width with only 0/1", () => {
    for (const [ch, rows] of Object.entries(GLYPHS)) {
      expect(rows.length, ch).toBe(GLYPH_ROWS);
      const w = rows[0].length;
      for (const r of rows) { expect(r.length, ch).toBe(w); expect(/^[01]+$/.test(r), ch).toBe(true); }
    }
  });
  it("digits are 5 wide and colon is defined", () => {
    for (let d = 0; d <= 9; d++) expect(GLYPHS[String(d)][0].length).toBe(5);
    expect(GLYPHS[":"]).toBeDefined();
  });
  it("fitCell shrinks with more characters", () => {
    expect(fitCell("12:34:56", 300, 100)).toBeLessThan(fitCell("12:34", 300, 100));
    expect(fitCell("12:34", 300, 100)).toBeGreaterThanOrEqual(3);
  });
});

import { BLOCK_GLYPHS, BLOCK_ROWS } from "./DotDigits";
describe("block glyphs", () => {
  it("digits are 3x5 and colon is one column", () => {
    for (let d = 0; d <= 9; d++) {
      const rows = BLOCK_GLYPHS[String(d)];
      expect(rows.length).toBe(BLOCK_ROWS);
      for (const r of rows) expect(r).toMatch(/^[01]{3}$/);
    }
    expect(BLOCK_GLYPHS[":"].every((r) => r.length === 1)).toBe(true);
  });
  it("blocks fit larger than dots for the same box", () => {
    expect(fitCell("12:34:56", 300, 100, "blocks")).toBeGreaterThan(fitCell("12:34:56", 300, 100, "dots"));
  });
});

describe("layoutDigits", () => {
  it("가로로 긴 카드는 한 줄", () => {
    // Arrange: 기본 시계 크기 근처
    const [w, h] = [280, 100];
    // Act
    const r = layoutDigits("12:34", w, h, "dots");
    // Assert
    expect(r.lines).toEqual(["12:34"]);
    expect(r.cell).toBe(fitCell("12:34", w, h, "dots"));
  });

  it("정사각형 카드는 두 줄이 더 커서 두 줄", () => {
    const r = layoutDigits("12:34", 200, 200, "dots");
    expect(r.lines).toEqual(["12", "34"]);
    expect(r.cell).toBeGreaterThan(fitCell("12:34", 200, 200, "dots"));
  });

  it("초가 있으면 시:분 / 초 로 나눈다", () => {
    const r = layoutDigits("12:34:56", 160, 240, "blocks");
    expect(r.lines).toEqual(["12:34", "56"]);
  });

  it("두 줄이 15% 넘게 크지 않으면 한 줄을 지킨다 (경계에서 오가지 않게)", () => {
    // Arrange: 두 줄 칸이 한 줄 칸과 비슷해지는 비율을 찾는다
    for (let h = 40; h <= 300; h += 5) {
      // Act
      const r = layoutDigits("12:34", 200, h, "dots");
      const one = fitCell("12:34", 200, h, "dots");
      // Assert
      if (r.lines.length === 2) expect(r.cell).toBeGreaterThan(one * 1.15);
      else expect(r.cell).toBe(one);
    }
  });

  it("콜론이 없으면 그대로 한 줄", () => {
    expect(layoutDigits("1234", 100, 300, "dots").lines).toEqual(["1234"]);
  });
});
