import { describe, expect, it } from "vitest";
import { BAR_FULL, BAR_THIN, MIN_COL, NUM_H, barMode, cellBox, monthFits } from "./fit";

// 원하는 한 줄 높이·한 칸 너비가 나오는 주 묶음 크기
const weeksFor = (rowH: number, colW: number) => ({ w: colW * 7 + 6 * 2, h: rowH * 6 + 5 * 2 });

describe("cellBox", () => {
  it("간격을 빼고 6줄·7칸으로 나눈다", () => {
    // Arrange
    const weeks = weeksFor(40, 30);
    // Act
    const { rowH, colW } = cellBox(weeks);
    // Assert
    expect(rowH).toBeCloseTo(40);
    expect(colW).toBeCloseTo(30);
  });
});

describe("monthFits", () => {
  const minRow = NUM_H + BAR_THIN.h + BAR_THIN.gap;

  it("날짜와 얇은 막대 한 줄이 딱 들어가면 월간", () => {
    expect(monthFits(weeksFor(minRow, MIN_COL))).toBe(true);
  });

  it("줄 높이가 1px 모자라면 목록", () => {
    expect(monthFits(weeksFor(minRow - 1, 60))).toBe(false);
  });

  it("칸 너비가 1px 모자라면 목록", () => {
    expect(monthFits(weeksFor(60, MIN_COL - 1))).toBe(false);
  });

  it("레이아웃으로는 들어가도 축소해 화면에서 작아지면 목록", () => {
    // Arrange: 레이아웃상 줄 높이 30px, 화면 배율 0.6 → 화면 18px < 최소
    const weeks = weeksFor(30, 40);
    // Act + Assert
    expect(monthFits(weeks, 1)).toBe(true);
    expect(monthFits(weeks, 0.6)).toBe(false);
  });

  it("확대된 카드는 레이아웃이 조금 모자라도 화면 크기로 들어가면 월간", () => {
    expect(monthFits(weeksFor(minRow - 2, MIN_COL), 1.2)).toBe(true);
  });

  it("아직 재지 않은(0) 크기는 목록으로 본다", () => {
    expect(monthFits({ w: 0, h: 0 })).toBe(false);
  });
});

describe("barMode", () => {
  it("줄이 넉넉하고 칸이 넓으면 글자 막대, 줄 수는 높이만큼(최대 4)", () => {
    // Arrange: 글자 막대 2줄이 들어가는 높이
    const rowH = NUM_H + 2 * (BAR_FULL.h + BAR_FULL.gap);
    // Act
    const bar = barMode(weeksFor(rowH, 1.5 * MIN_COL));
    // Assert
    expect(bar).toMatchObject({ thin: false, lanes: 2, h: BAR_FULL.h });
    expect(barMode(weeksFor(500, 80)).lanes).toBe(4);
  });

  it("칸이 좁으면 높이가 있어도 얇은 선", () => {
    const bar = barMode(weeksFor(100, 1.5 * MIN_COL - 1));
    expect(bar.thin).toBe(true);
    expect(bar.lanes).toBe(3);
  });

  it("글자 막대 한 줄도 안 들어가면 얇은 선 — 줄 수는 들어가는 만큼(최소 1)", () => {
    const rowH = NUM_H + BAR_FULL.h + BAR_FULL.gap - 1;
    const bar = barMode(weeksFor(rowH, 60));
    expect(bar.thin).toBe(true);
    expect(bar.lanes).toBe(2);
    expect(barMode(weeksFor(NUM_H, 60)).lanes).toBe(1);
  });
});
