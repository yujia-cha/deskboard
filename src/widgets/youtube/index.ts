import type { WidgetDefinition } from "../types";
import { YouTubeNow, type YouTubeNowSettings } from "./YouTubeNow";

export const youtubeWidget: WidgetDefinition<YouTubeNowSettings> = {
  id: "youtube",
  title: "YouTube Music",
  description: "지금 재생 중인 YouTube Music 곡 — 재생 제어·시간 이동 (로그인 불필요)",
  icon: "▶",
  component: YouTubeNow,
  defaultSize: { w: 380, h: 170 },
  minSize: { w: 240, h: 110 },
  settingsSchema: [
    { key: "source", label: "보여 줄 것", type: "select", default: "youtube", options: [
      { value: "youtube", label: "YouTube Music·YouTube (브라우저 포함)" },
      { value: "all", label: "모든 미디어 앱 (Spotify 등)" },
    ] },
    { key: "note", type: "note", label: "YouTube Music 앱(PWA·데스크톱)이 먼저 보여요. 브라우저 탭은 사이트를 알려 주지 않아, 브라우저에서 재생 중인 다른 영상·음악도 함께 보일 수 있어요. YouTube 플레이어 위젯이 트는 영상은 여기에 나오지 않아요." },
    { key: "showArt", label: "썸네일", type: "boolean", default: true },
  ],
};
