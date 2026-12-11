/**
 * YouTube / YouTube Music 링크에서 동영상·재생목록 id 를 뽑아 플레이어의 시작 주소를 만든다.
 *
 * 받는 꼴: youtube.com/watch?v=… · youtu.be/… · youtube.com/shorts/… · youtube.com/live/… ·
 * youtube.com/embed/… · youtube.com/playlist?list=… · music.youtube.com/watch?v=…&list=… ·
 * 그리고 id 만 붙여넣은 것(11자 동영상 id).
 *
 * id 는 정해진 글자만 통과시킨다 — 주소에 그대로 들어가기 때문이다.
 */
export interface YouTubeRef { videoId: string | null; listId: string | null }

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const LIST_ID = /^[A-Za-z0-9_-]{10,64}$/;
const HOSTS = /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com)$/i;

export function parseYouTube(input: string): YouTubeRef | null {
  const text = input.trim();
  if (!text) return null;
  if (VIDEO_ID.test(text)) return { videoId: text, listId: null };

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  let videoId: string | null = null;
  if (host === "youtu.be") {
    videoId = url.pathname.split("/")[1] ?? null;
  } else if (HOSTS.test(host)) {
    const [, first, second] = url.pathname.split("/");
    if (first === "watch") videoId = url.searchParams.get("v");
    else if (["shorts", "live", "embed", "v"].includes(first)) videoId = second ?? null;
  } else {
    return null;
  }
  const list = url.searchParams.get("list");
  const ref = {
    videoId: videoId && VIDEO_ID.test(videoId) ? videoId : null,
    listId: list && LIST_ID.test(list) ? list : null,
  };
  return ref.videoId || ref.listId ? ref : null;
}

export const HOME = "https://www.youtube.com/";

/**
 * 플레이어가 처음 열 주소. 설정의 링크가 동영상·재생목록이면 그 페이지, 비었거나 읽을 수 없으면 홈.
 * id 는 `parseYouTube` 가 허용 글자만 통과시킨 것이라 그대로 넣어도 된다.
 */
export function startPage(input: string): string {
  const ref = parseYouTube(input);
  if (!ref) return HOME;
  if (ref.videoId) {
    const q = new URLSearchParams({ v: ref.videoId });
    if (ref.listId) q.set("list", ref.listId);
    return `${HOME}watch?${q.toString()}`;
  }
  return `${HOME}playlist?list=${ref.listId}`;
}

/** 화면 모드: 자동이면 폭이 좁을 때 모바일 화면(m.youtube.com). */
export type ViewMode = "auto" | "mobile" | "desktop";
export const MOBILE_BELOW_PX = 560;
export function isMobileView(mode: ViewMode, width: number): boolean {
  return mode === "mobile" || (mode !== "desktop" && width < MOBILE_BELOW_PX);
}

/** 두 사각형이 겹치는가 (닿기만 하면 겹치지 않음) — 팝업이 플레이어를 덮는지 본다. */
export interface Box { x: number; y: number; w: number; h: number }
export function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
