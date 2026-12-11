/**
 * 시스템 미디어 세션(`providers/media`) 중 무엇을 보여 줄지 고르는 순수 함수들.
 *
 * 브라우저 탭은 어느 사이트인지 알려 주지 않는다 — 그래서 "YouTube 만" 은
 * **YouTube/YouTube Music 앱 + 브라우저** 를 뜻한다(Spotify·게임·동영상 플레이어 앱을 거른다).
 */
export interface MediaSession {
  app_id: string;
  title: string;
  artist: string;
  album: string;
  playing: boolean;
  position_ms: number;
  duration_ms: number;
  updated_at_ms: number;
  thumb: string | null;
  is_current: boolean;
}

export type SourceKind = "ytmusic" | "youtube" | "browser" | "app";
export type SourceFilter = "youtube" | "all";

/**
 * 설치형 YouTube 계열 앱. 크롬/엣지 PWA 는 `Chrome._crx_<확장 id>` 꼴이다.
 * - cinhimbnkkaeohfgghhklpknlkffjgod: YouTube Music PWA
 * - agimnkijcaahngcdmfeangaknmldooml: YouTube PWA
 */
const YT_MUSIC = [/cinhimbnkkaeohfgghhklpknlkffjgod/i, /youtube-?music/i, /ytmusic/i, /th-ch\./i];
const YOUTUBE = [/agimnkijcaahngcdmfeangaknmldooml/i, /youtube/i];
const BROWSERS: [RegExp, string][] = [
  [/^msedge|microsoftedge/i, "Edge"],
  [/chrome/i, "Chrome"],
  [/firefox|^308046B0AF4A39CB$/i, "Firefox"],
  [/brave/i, "Brave"],
  [/whale/i, "Whale"],
  [/opera/i, "Opera"],
  [/vivaldi/i, "Vivaldi"],
];

/** 앱 id 로 출처를 가른다. PWA 는 브라우저 id 를 품고 있으므로 YouTube 계열을 **먼저** 본다. */
export function classify(appId: string): { kind: SourceKind; label: string } {
  if (YT_MUSIC.some((r) => r.test(appId))) return { kind: "ytmusic", label: "YouTube Music" };
  if (YOUTUBE.some((r) => r.test(appId))) return { kind: "youtube", label: "YouTube" };
  const browser = BROWSERS.find(([r]) => r.test(appId));
  if (browser) return { kind: "browser", label: browser[1] };
  const name = appId.split(/[\\/!]/).pop()?.replace(/\.exe$/i, "") || appId;
  return { kind: "app", label: name };
}

/**
 * 고르는 순서: **재생 중** > YouTube 계열 앱 > 시스템이 고른 현재 세션.
 * 재생 여부가 출처보다 먼저다 — 멈춰 둔 YT Music 앱이 재생 중인 브라우저를 가리면 안 된다.
 */
const score = (s: MediaSession) => {
  const k = classify(s.app_id).kind;
  return (s.playing ? 4 : 0) + (k === "ytmusic" || k === "youtube" ? 2 : 0) + (s.is_current ? 1 : 0);
};

/**
 * 보여 줄 세션 하나. 재생 중이 아니어도(일시정지) 남겨 둔다 — 멈춘 곡을 다시 틀 수 있어야 한다.
 * 제목이 빈 세션(광고 사이·로딩 중)은 고르지 않는다.
 */
export function pickSession(sessions: MediaSession[], filter: SourceFilter): MediaSession | null {
  const pool = filter === "all" ? sessions : sessions.filter((s) => classify(s.app_id).kind !== "app");
  const usable = pool.filter((s) => s.title.trim() !== "");
  if (usable.length === 0) return null;
  return usable.reduce((best, s) => (score(s) > score(best) ? s : best));
}

/**
 * 지금의 재생 위치(ms). 재생 중이면 SMTC 가 위치를 찍은 시각부터 흐른 만큼 더한다.
 * 시계가 어긋나 음수가 되거나 길이를 넘지 않도록 자른다.
 */
export function progressAt(s: Pick<MediaSession, "playing" | "position_ms" | "duration_ms" | "updated_at_ms">, now: number): number {
  let p = s.position_ms;
  if (s.playing && s.updated_at_ms > 0) p += Math.max(0, now - s.updated_at_ms);
  p = Math.max(0, p);
  return s.duration_ms > 0 ? Math.min(s.duration_ms, p) : p;
}

/** 음수는 0:00, 1시간이 넘으면 h:mm:ss. */
export function formatTime(ms: number): string {
  const t = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
