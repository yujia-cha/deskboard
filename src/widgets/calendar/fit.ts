/**
 * 월간 달력이 **실제로 잰** 주 묶음(`.cal-weeks`) 크기에 맞춰 무엇을 그릴지 — 순수 함수.
 * 위젯 전체 크기에서 다른 줄 높이를 숫자로 빼던 추정을 대신한다.
 */

/** 날짜 숫자 줄 높이(px) — 막대는 그 아래부터 깐다. */
export const NUM_H = 17;
/** 글자가 들어가는 막대 / 좁을 때의 얇은 선 (높이 + 줄 간격) */
export const BAR_FULL = { h: 13, gap: 2 };
export const BAR_THIN = { h: 3, gap: 2 };
/** 열 하나에 두 자리 날짜가 들어가는 최소 너비(px) — 날짜 숫자 줄 높이(NUM_H)에서 낸 값 */
export const MIN_COL = 20;

/** 주 줄 사이 간격(px) — Calendar.css 의 `.cal-weeks { gap }` 과 같다 */
const WEEK_GAP = 2;

/** 실제로 잰 주 묶음(`.cal-weeks`) 크기에서 한 줄 높이·한 칸 너비 */
export function cellBox(weeks: { w: number; h: number }) {
  return { rowH: (weeks.h - 5 * WEEK_GAP) / 6, colW: (weeks.w - 6 * WEEK_GAP) / 7 };
}

/**
 * 날짜 숫자 + 얇은 막대 한 줄이 **화면에서 읽을 만한 크기로** 들어가는가 — 아니면 자동 보기는 목록으로.
 * `scale` 은 화면 배율(위젯 내용 zoom). 작은 카드는 내용을 축소해 레이아웃상으로는 들어가도
 * 글자가 7px 이 되므로, 레이아웃 크기에 배율을 곱한 화면 크기로 본다.
 */
export function monthFits(weeks: { w: number; h: number }, scale = 1): boolean {
  const { rowH, colW } = cellBox(weeks);
  return rowH * scale >= NUM_H + BAR_THIN.h + BAR_THIN.gap && colW * scale >= MIN_COL;
}

/**
 * 막대 모양을 **실제로 잰** 주 줄 크기에서 정한다. 한 줄에 글자 막대가 하나도 안 들어가거나
 * 칸이 좁으면(날짜 칸의 1.5배 — 글자 막대에 한두 글자도 안 들어감) 얇은 선으로 바꾼다 — 기간은 보이되 제목은 목록에서 읽는다.
 */
export function barMode(weeks: { w: number; h: number }) {
  const { rowH, colW } = cellBox(weeks);
  const full = Math.max(0, Math.min(4, Math.floor((rowH - NUM_H) / (BAR_FULL.h + BAR_FULL.gap))));
  if (colW >= 1.5 * MIN_COL && full >= 1) return { thin: false, lanes: full, ...BAR_FULL };
  const thin = Math.max(1, Math.min(3, Math.floor((rowH - NUM_H) / (BAR_THIN.h + BAR_THIN.gap))));
  return { thin: true, lanes: thin, ...BAR_THIN };
}
