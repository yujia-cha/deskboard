/**
 * YouTube / YouTube Music 링크에서 동영상·재생목록 id 를 뽑고 임베드 주소를 만든다.
 *
 * 받는 꼴: youtube.com/watch?v=… · youtu.be/… · youtube.com/shorts/… · youtube.com/live/… ·
 * youtube.com/embed/… · youtube.com/playlist?list=… · music.youtube.com/watch?v=…&list=… ·
 * 그리고 id 만 붙여넣은 것(11자 동영상 id).
 *
 * id 는 정해진 글자만 통과시킨다 — 임베드 주소에 그대로 들어가기 때문이다.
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

/**
 * 임베드 주소. 쿠키를 덜 남기는 youtube-nocookie 를 쓴다.
 * `origin` 은 IFrame API 가 요구하는 값으로, 웹뷰의 출처(`location.origin`)를 넘긴다.
 */
export function embedUrl(ref: YouTubeRef, origin: string): string {
  const path = ref.videoId ? `embed/${ref.videoId}` : "embed/videoseries";
  const q = new URLSearchParams({ rel: "0", playsinline: "1" });
  if (ref.listId) q.set("list", ref.listId);
  if (/^https?:\/\/[^/]+$/i.test(origin)) q.set("origin", origin);
  return `https://www.youtube-nocookie.com/${path}?${q.toString()}`;
}
