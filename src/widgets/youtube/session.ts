import type { Timeline } from "../../core/seek";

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

export type SourceKind = "ytmusic" | "youtube" | "browser" | "app" | "self";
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

/**
 * 대시보드 자신 — YouTube 플레이어 위젯(웹뷰)이 재생하면 SMTC 에 우리 앱으로 올라온다.
 * 그 위젯은 유튜브 화면을 그대로 보여 주므로 여기서 또 보일 필요가 없다. 웹뷰 런타임(`msedgewebview2`)은
 * `^msedge` 에 걸리므로 브라우저보다 **먼저** 본다.
 */
const SELF = /deskboard|msedgewebview2/i;

/** 앱 id 로 출처를 가른다. PWA 는 브라우저 id 를 품고 있으므로 YouTube 계열을 **먼저** 본다. */
export function classify(appId: string): { kind: SourceKind; label: string } {
  if (SELF.test(appId)) return { kind: "self", label: "Deskboard" };
  if (YT_MUSIC.some((r) => r.test(appId))) return { kind: "ytmusic", label: "YouTube Music" };
  if (YOUTUBE.some((r) => r.test(appId))) return { kind: "youtube", label: "YouTube" };
  const browser = BROWSERS.find(([r]) => r.test(appId));
  if (browser) return { kind: "browser", label: browser[1] };
  const name = appId.split(/[\\/!]/).pop()?.replace(/\.exe$/i, "") || appId;
  return { kind: "app", label: name };
}

/**
 * 고르는 순서: **재생 중** > YouTube Music 앱 > YouTube 앱 > 시스템이 고른 현재 세션.
 * 재생 여부가 출처보다 먼저다 — 멈춰 둔 YT Music 앱이 재생 중인 브라우저를 가리면 안 된다.
 */
const score = (s: MediaSession) => {
  const k = classify(s.app_id).kind;
  return (s.playing ? 8 : 0) + (k === "ytmusic" ? 4 : k === "youtube" ? 2 : 0) + (s.is_current ? 1 : 0);
};

/** 세션을 시간 바가 쓰는 꼴로. */
export function toTimeline(s: MediaSession): Timeline {
  return { positionMs: s.position_ms, durationMs: s.duration_ms, playing: s.playing, at: s.updated_at_ms };
}

/**
 * 보여 줄 세션 하나. 재생 중이 아니어도(일시정지) 남겨 둔다 — 멈춘 곡을 다시 틀 수 있어야 한다.
 * 제목이 빈 세션(광고 사이·로딩 중)은 고르지 않는다.
 */
export function pickSession(sessions: MediaSession[], filter: SourceFilter): MediaSession | null {
  const pool = sessions.filter((s) => {
    const k = classify(s.app_id).kind;
    return k !== "self" && (filter === "all" || k !== "app");
  });
  const usable = pool.filter((s) => s.title.trim() !== "");
  if (usable.length === 0) return null;
  return usable.reduce((best, s) => (score(s) > score(best) ? s : best));
}
