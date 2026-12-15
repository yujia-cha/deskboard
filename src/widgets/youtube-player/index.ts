import type { WidgetDefinition } from "../types";
import { YouTubePlayer, type YouTubePlayerSettings } from "./YouTubePlayer";

export const youtubePlayerWidget: WidgetDefinition<YouTubePlayerSettings> = {
  id: "youtube-player",
  title: "YouTube 플레이어",
  description: "위젯 안의 작은 브라우저로 YouTube 를 그대로 — 검색·추천·재생목록 (로그인은 선택)",
  icon: "📺",
  component: YouTubePlayer,
  defaultSize: { w: 420, h: 320 },
  minSize: { w: 260, h: 200 },
  settingsSchema: [
    { key: "autoStart", label: "앱을 켤 때 바로 시작", type: "boolean", default: false },
    { key: "url", label: "시작 페이지 (동영상·재생목록 링크, 비우면 홈)", type: "text", default: "", placeholder: "https://www.youtube.com/watch?v=…" },
    { key: "volume", label: "소리 크기", type: "number", default: 100, min: 0, max: 100, step: 5 },
    { key: "muted", label: "음소거", type: "boolean", default: false },
    { key: "note", type: "note", label: "유튜브·구글 주소만 열고, 다른 링크는 기본 브라우저로 열어요. 처음에는 ▶ 시작을 눌러야 YouTube 를 불러오고, ⏻ 로 끄면 플레이어를 닫아 메모리를 돌려줘요. 편집 모드나 설정 창이 열려 있는 동안에는 화면을 잠시 숨겨요. 소리는 위젯 위쪽 막대로 조절하고, 다음 영상에도 그대로 이어져요." },
  ],
};
