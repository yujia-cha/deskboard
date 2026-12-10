import type { WidgetDefinition } from "../types";
import { Calendar, type CalendarSettings } from "./Calendar";

export const calendarWidget: WidgetDefinition<CalendarSettings> = {
  id: "calendar",
  title: "캘린더",
  description: "월간 달력과 일정 (이 PC 에만 저장)",
  icon: "📅",
  component: Calendar,
  defaultSize: { w: 320, h: 400 },
  minSize: { w: 230, h: 230 },
  settingsSchema: [
    { key: "weekStartsMonday", label: "월요일 시작", type: "boolean", default: false },
  ],
};
