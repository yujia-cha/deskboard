/**
 * 카드 테두리 색 — "auto"(팔레트 기본) · "accent"(강조색 따라가기) · "#rrggbb"(직접 고른 색).
 *
 * 색만 바꾸고 **진하기 슬라이더는 그대로 살린다** — 고른 색을 진하기만큼 투명하게 섞는다.
 * 팔레트 기본(`--border`)은 버튼·입력란 테두리에도 쓰이므로 건드리지 않고, 카드 테두리
 * (`--card-border-color`)만 바꾼다.
 */
export type BorderColor = "auto" | "accent" | `#${string}`;

const HEX = /^#[0-9a-fA-F]{6}$/;

/** 저장값을 믿지 않는다 — 모르는 값은 기본으로 되돌린다 (옛 버전엔 키가 없다). */
export function normalizeBorderColor(v: unknown): BorderColor {
  if (v === "accent") return "accent";
  if (typeof v === "string" && HEX.test(v)) return v.toLowerCase() as BorderColor;
  return "auto";
}

/**
 * `--card-border-color` 에 넣을 CSS 값. `null` 이면 속성을 지워 팔레트 기본을 쓴다.
 * 진하기 0 → 25%, 100 → 100% — 0 에서도 고른 색이 보이도록 바닥을 둔다.
 */
export function cardBorderColorCss(color: BorderColor, strength: number): string | null {
  if (color === "auto") return null;
  const k = Number.isFinite(strength) ? Math.min(100, Math.max(0, strength)) / 100 : 0.65;
  const pct = Math.round(25 + 75 * k);
  const base = color === "accent" ? "var(--accent)" : color;
  return `color-mix(in srgb, ${base} ${pct}%, transparent)`;
}

/**
 * 위젯 하나의 테두리 색을 따로 칠해야 하면 그 CSS 값, 아니면 `null`.
 *
 * `--card-border-color` 는 `:root` 에서 계산돼 내려오므로 그 안의 `var(--accent)` 는 **전역**
 * 강조색으로 굳는다. 위젯별 강조색을 둔 위젯은 "강조색" 테두리가 자기 색을 따라가도록
 * 요소에 직접 칠해야 한다 — 그 요소에서 `var(--accent)` 가 위젯 색으로 풀린다.
 */
export function widgetBorderColorCss(color: BorderColor, strength: number, instanceAccent: string | null | undefined): string | null {
  return color === "accent" && instanceAccent ? cardBorderColorCss("accent", strength) : null;
}
