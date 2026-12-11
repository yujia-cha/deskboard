/**
 * 재생 시간 바의 순수 계산 — `components/SeekBar` 가 쓴다 (YouTube Music·Spotify 공용).
 *
 * 두 가지를 푼다.
 * 1. **보간**: 백엔드는 "어느 시각에 어디였다"(`Timeline`)만 알려 준다. 그 사이는 흐른 시간으로 채운다.
 * 2. **낙관적 시크**: 바를 누르면 그 자리로 **먼저** 옮겨 그린다(`Pending`). 앱이 실제로 옮겼다는
 *    소식이 올 때까지 도착하는 옛 위치는 무시한다 — 안 그러면 막대가 옛 자리로 튀었다 돌아온다.
 */
export interface Timeline {
  /** `at` 시점의 위치(ms) */
  positionMs: number;
  durationMs: number;
  playing: boolean;
  /** 위치를 잰 시각(unix ms). 0 이면 모른다 — 보간하지 않는다. */
  at: number;
}

export interface Pending {
  targetMs: number;
  /** 누른 시각 */
  at: number;
}

/** 앱이 시크를 반영할 때까지 기다려 주는 최대 시간. 지나면 서버 값을 그대로 믿는다. */
export const PENDING_TIMEOUT_MS = 2500;
/** 서버 위치가 목표에서 이 안이면 "반영됐다" 로 본다. */
export const SETTLE_TOLERANCE_MS = 1500;
/** 화살표 키 한 번에 움직이는 양 */
export const KEY_STEP_MS = 5000;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** `now` 의 위치. 재생 중이면 흐른 만큼 더하고 0 ~ 길이로 자른다. */
export function positionAt(t: Timeline, now: number): number {
  let p = t.positionMs;
  if (t.playing && t.at > 0) p += Math.max(0, now - t.at);
  p = Math.max(0, p);
  return t.durationMs > 0 ? Math.min(t.durationMs, p) : p;
}

/** 보류 중인 시크가 있으면 그 자리를 기준으로 한 타임라인. */
export function pendingTimeline(server: Timeline, p: Pending): Timeline {
  return { ...server, positionMs: p.targetMs, at: p.at };
}

/**
 * 서버 값이 왔을 때 보류 중인 시크를 계속 붙들지 정한다.
 * - 시간이 다 됐으면 놓는다(앱이 시크를 조용히 무시한 경우 — 서버 값이 맞다).
 * - 서버 위치가 목표(+흐른 시간) 근처면 반영된 것이니 놓는다.
 * - 아니면 아직 옛 값이다 — 붙든다.
 */
export function keepPending(server: Timeline, p: Pending, now: number): boolean {
  if (now - p.at > PENDING_TIMEOUT_MS) return false;
  const expected = positionAt(pendingTimeline(server, p), now);
  return Math.abs(positionAt(server, now) - expected) > SETTLE_TOLERANCE_MS;
}

/** 화면에 그릴 위치. */
export function displayPosition(server: Timeline, p: Pending | null, now: number): number {
  return positionAt(p ? pendingTimeline(server, p) : server, now);
}

/** 포인터 x 좌표 → 위치(ms). 바 밖으로 나가도 처음/끝에 붙는다. */
export function positionFromPointer(clientX: number, left: number, width: number, durationMs: number): number {
  if (width <= 0 || durationMs <= 0) return 0;
  return Math.round(clamp((clientX - left) / width, 0, 1) * durationMs);
}

/** 키보드 조작. 해당 없는 키는 null. */
export function positionFromKey(key: string, current: number, durationMs: number): number | null {
  switch (key) {
    case "ArrowLeft": case "ArrowDown": return clamp(current - KEY_STEP_MS, 0, durationMs);
    case "ArrowRight": case "ArrowUp": return clamp(current + KEY_STEP_MS, 0, durationMs);
    case "PageDown": return clamp(current - durationMs / 10, 0, durationMs);
    case "PageUp": return clamp(current + durationMs / 10, 0, durationMs);
    case "Home": return 0;
    case "End": return durationMs;
    default: return null;
  }
}

/** 음수는 0:00, 1시간이 넘으면 h:mm:ss. */
export function formatTime(ms: number): string {
  const t = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
