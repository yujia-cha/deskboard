/** 플레이어 위젯의 소리 조절 — 순수 계산만. 값은 0~100 정수, 5 단위로 움직인다. */
export const VOLUME_STEP = 5;
export const DEFAULT_VOLUME = 100;

export function clampVolume(v: unknown): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.round(v) : DEFAULT_VOLUME;
  return Math.min(100, Math.max(0, n));
}

/** 휠 한 칸: 위로 굴리면(deltaY < 0) 커지고 아래로 굴리면 작아진다. 0 이면 그대로. */
export function wheelVolume(v: number, deltaY: number): number {
  if (deltaY === 0) return clampVolume(v);
  return clampVolume(v + (deltaY < 0 ? VOLUME_STEP : -VOLUME_STEP));
}

/** 음소거 버튼 아이콘. 소리 0 도 음소거처럼 보인다. */
export function volumeIcon(level: number, muted: boolean): string {
  if (muted || level === 0) return "🔇";
  return level < 50 ? "🔉" : "🔊";
}
