import type { WidgetDefinition } from "../types";
import { Calendar, type CalendarSettings } from "./Calendar";

export const calendarWidget: WidgetDefinition<CalendarSettings> = {
  id: "calendar",
  title: "캘린더",
  description: "월간 달력과 일정 (이 PC 에만 저장)",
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
  ],
};
