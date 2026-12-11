import type { WidgetDefinition } from "../types";
import { YouTubePlayer, type YouTubePlayerSettings } from "./YouTubePlayer";

export const youtubePlayerWidget: WidgetDefinition<YouTubePlayerSettings> = {
  id: "youtube-player",
  title: "YouTube 플레이어",
  description: "링크를 붙여넣어 위젯 안에서 재생 (로그인 없음 — 광고·퍼가기 제한 있음)",
  icon: "📺",
  component: YouTubePlayer,
  defaultSize: { w: 400, h: 240 },
  minSize: { w: 220, h: 130 },
  settingsSchema: [
    { key: "url", label: "링크 (동영상·재생목록·YT Music)", type: "text", default: "", placeholder: "https://www.youtube.com/watch?v=…" },
  ],
};
