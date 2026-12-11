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
    { key: "url", label: "시작 페이지 (동영상·재생목록 링크, 비우면 홈)", type: "text", default: "", placeholder: "https://www.youtube.com/watch?v=…" },
    { key: "view", label: "화면", type: "select", default: "auto", options: [
      { value: "auto", label: "자동 (좁으면 모바일 화면)" },
      { value: "mobile", label: "모바일 (m.youtube.com)" },
      { value: "desktop", label: "PC" },
    ] },
    { key: "note", type: "note", label: "유튜브·구글 주소만 열고, 다른 링크는 기본 브라우저로 열어요. 편집 모드나 설정 창이 열려 있는 동안에는 화면을 잠시 숨겨요." },
  ],
};
