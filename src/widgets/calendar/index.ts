import type { WidgetDefinition } from "../types";
import { Calendar, type CalendarSettings } from "./Calendar";

export const calendarWidget: WidgetDefinition<CalendarSettings> = {
  id: "calendar",
  title: "캘린더",
  description: "월간 달력과 일정 (이 PC 에 저장, 구글 캘린더 함께 보기는 OAuth 클라이언트 필요)",
  icon: "📅",
  component: Calendar,
  defaultSize: { w: 320, h: 400 },
  // 작게 줄이면 '다가오는 일정' 목록으로 바뀐다 (보기: 자동)
  minSize: { w: 170, h: 110 },
  settingsSchema: [
    { key: "view", label: "보기", type: "select", default: "auto",
      options: [
        { value: "auto", label: "자동 (작으면 다가오는 일정)" },
        { value: "month", label: "월간 달력" },
        { value: "agenda", label: "다가오는 일정" },
      ] },
    { key: "weekStartsMonday", label: "월요일 시작", type: "boolean", default: false },
    { key: "showGoogle", label: "구글 캘린더 일정 함께 보기", type: "boolean", default: true },
    { key: "googleNote", type: "note", label: "연결은 위젯 오른쪽 위의 G 버튼에서 해요. 구글 일정은 읽기 전용이에요.",
      showIf: { key: "showGoogle", equals: true } },
  ],
};
