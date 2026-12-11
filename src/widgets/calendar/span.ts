/**
 * 여러 날 일정의 날짜 계산 — 화면과 떼어 둔 순수 함수들 (테스트: `span.test.ts`).
 *
 * 날짜는 전부 **로컬 날짜 문자열** `yyyy-MM-dd` 로 다룬다. 저장 형식이 ISO 로컬 시각이라
 * 사전순 = 시간순이고, `Date` 로 바꿨다 되돌리는 사이 시간대가 끼어들 일이 없다.
 *
 * 종일 일정의 종료일은 **그날 포함**이다 (12/11~12/15 = 5일). 시간이 있는 일정이 다음날
 * 0시에 끝나면 그 날은 걸치지 않은 것으로 본다 (22:00~00:00 은 하루짜리).
 */
import { addDays, differenceInCalendarDays, format } from "date-fns";

export interface SpanEvent {
  id: string; title: string; starts_at: string; ends_at: string; all_day: boolean; color: string; note: string;
}

export const dayKey = (d: Date) => format(d, "yyyy-MM-dd");
/** `yyyy-MM-dd`(뒤에 시각이 붙어 있어도 됨) → 그날 0시의 로컬 Date. */
export const keyToDate = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const addDayKey = (key: string, n: number) => dayKey(addDays(keyToDate(key), n));
export const daysBetween = (a: string, b: string) => differenceInCalendarDays(keyToDate(b), keyToDate(a));

/** 일정이 걸치는 첫날과 마지막 날 (둘 다 포함). */
export function eventDays(ev: Pick<SpanEvent, "starts_at" | "ends_at" | "all_day">): { start: string; end: string } {
  const start = ev.starts_at.slice(0, 10);
  let end = ev.ends_at.slice(0, 10);
  if (!ev.all_day && end > start && /T00:00(:00)?$/.test(ev.ends_at)) end = addDayKey(end, -1);
  if (end < start) end = start; // 잘못 저장된 값도 최소 하루로 그린다
  return { start, end };
}

/** 걸치는 날 수 (하루짜리 = 1). */
export const spanLength = (ev: Pick<SpanEvent, "starts_at" | "ends_at" | "all_day">) => {
  const { start, end } = eventDays(ev);
  return daysBetween(start, end) + 1;
};

export const coversDay = (ev: SpanEvent, day: string) => {
  const { start, end } = eventDays(ev);
  return start <= day && day <= end;
};

/** 그날에 걸친 일정 — 여러 날·종일이 위, 그 다음 시작 순. */
export function eventsOnDay<E extends SpanEvent>(events: E[], day: string): E[] {
  return events
    .filter((e) => coversDay(e, day))
    .sort((a, b) => rank(b) - rank(a) || a.starts_at.localeCompare(b.starts_at) || a.title.localeCompare(b.title));
}
const rank = (e: SpanEvent) => (spanLength(e) > 1 ? 2 : e.all_day ? 1 : 0);

/** 선택한 날 목록에 붙이는 설명 — "5일 중 4일째 · 12/11~12/15". 하루짜리면 null. */
export function spanLabel(ev: SpanEvent, day: string): string | null {
  const { start, end } = eventDays(ev);
  const n = daysBetween(start, end) + 1;
  if (n <= 1) return null;
  const md = (k: string) => `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))}`;
  return `${n}일 중 ${daysBetween(start, day) + 1}일째 · ${md(start)}~${md(end)}`;
}

export interface Segment<E> {
  ev: E;
  /** 0~6, 주 안의 칸 */
  col: number;
  /** 칸 수 (1 이상) */
  span: number;
  lane: number;
  /** 앞 주에서 이어진다 (◂) / 다음 주로 이어진다 (▸) */
  fromPrev: boolean;
  toNext: boolean;
}

export interface WeekLayout<E> {
  segments: Segment<E>[];
  /** 칸마다 줄이 모자라 그리지 못한 일정 수 ("+N"). */
  hidden: number[];
}

/**
 * 한 주(7칸)에 일정 막대를 줄(레인)에 배치한다.
 *
 * 순서는 **이른 것 먼저, 같으면 긴 것 먼저** — 긴 막대가 위쪽 줄을 잡아야 짧은 것들이 그
 * 아래에서 빈틈을 메운다. 각 일정은 자기 칸 전체가 비어 있는 가장 낮은 줄에 들어간다.
 * `maxLanes` 를 넘는 일정은 그리지 않고 걸친 칸마다 `hidden` 을 하나씩 올린다 — 막대 하나를
 * 줄이 남는 칸에서만 반쯤 그리면 어디서 시작하는지 오해하게 된다.
 */
export function layoutWeek<E extends SpanEvent>(events: E[], weekStart: string, maxLanes: number): WeekLayout<E> {
  const weekEnd = addDayKey(weekStart, 6);
  const items = events
    .map((ev) => ({ ev, ...eventDays(ev) }))
    .filter((x) => x.start <= weekEnd && x.end >= weekStart)
    .map((x) => {
      const s = x.start < weekStart ? weekStart : x.start;
      const e = x.end > weekEnd ? weekEnd : x.end;
      const col = daysBetween(weekStart, s);
      return { ...x, col, span: daysBetween(s, e) + 1, fromPrev: x.start < weekStart, toNext: x.end > weekEnd };
    })
    .sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end)
      || Number(b.ev.all_day) - Number(a.ev.all_day) || a.ev.starts_at.localeCompare(b.ev.starts_at) || a.ev.title.localeCompare(b.ev.title));

  const used: boolean[][] = []; // used[lane][col]
  const segments: Segment<E>[] = [];
  const hidden = Array<number>(7).fill(0);
  for (const it of items) {
    let lane = 0;
    while (lane < maxLanes && used[lane]?.slice(it.col, it.col + it.span).some(Boolean)) lane++;
    if (lane >= maxLanes) {
      for (let c = it.col; c < it.col + it.span; c++) hidden[c]++;
      continue;
    }
    used[lane] ??= Array(7).fill(false);
    for (let c = it.col; c < it.col + it.span; c++) used[lane][c] = true;
    segments.push({ ev: it.ev, col: it.col, span: it.span, lane, fromPrev: it.fromPrev, toNext: it.toNext });
  }
  return { segments, hidden };
}

/** 끌어서 고른 두 날 — 어느 쪽으로 끌었든 이른 날이 시작. */
export function dragRange(a: string, b: string): { start: string; end: string } {
  return a <= b ? { start: a, end: b } : { start: b, end: a };
}

/** 저장 전에 막을 것. 문제가 없으면 null. 백엔드도 같은 검사를 한다(최후 방어선). */
export function validateEvent(ev: Pick<SpanEvent, "title" | "starts_at" | "ends_at">): string | null {
  if (!ev.title.trim()) return "제목을 입력해 주세요";
  if (!ev.starts_at || !ev.ends_at) return "시작과 종료를 입력해 주세요";
  if (ev.ends_at < ev.starts_at) return "종료가 시작보다 빠를 수 없어요";
  return null;
}

/** `yyyy-MM-ddTHH:mm` 을 벽시계 그대로의 분으로 — 시간대·서머타임과 무관하게 길이를 잰다. */
const TIMED = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;
const wallMinutes = (s: string): number | null => {
  const m = TIMED.exec(s);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) / 60000;
};
const fromWallMinutes = (min: number): string => new Date(min * 60000).toISOString().slice(0, 16);

/**
 * 시작을 옮기면 **길이를 지킨 채** 종료도 같이 옮긴다 — 시작만 바꿨다가 종료가 앞서는 일을 막는다.
 * 시간 일정은 분 단위 길이(09:00~10:00 의 시작을 15:00 으로 → 15:00~16:00), 종일은 날 수를 지킨다.
 */
export function moveStart<E extends SpanEvent>(ev: E, nextStart: string): E {
  if (!nextStart) return { ...ev, starts_at: nextStart };
  const [s0, e0, s1] = [wallMinutes(ev.starts_at), wallMinutes(ev.ends_at), wallMinutes(nextStart)];
  if (!ev.all_day && s0 !== null && e0 !== null && s1 !== null) {
    return { ...ev, starts_at: nextStart, ends_at: fromWallMinutes(s1 + Math.max(0, e0 - s0)) };
  }
  const shift = daysBetween(ev.starts_at, nextStart);
  const endDay = addDayKey(ev.ends_at, shift);
  const time = (s: string) => s.slice(10); // "" 또는 "T09:00"
  let ends_at = endDay + time(ev.ends_at);
  if (ends_at < nextStart) ends_at = nextStart; // 형식이 섞인 값이라도 거꾸로는 두지 않는다
  return { ...ev, starts_at: nextStart, ends_at };
}

/** 편집기의 [−1일][+1일]. 시작보다 앞으로는 가지 않는다. */
export function nudgeEnd<E extends SpanEvent>(ev: E, days: number): E {
  const next = addDayKey(ev.ends_at, days) + ev.ends_at.slice(10);
  return next < ev.starts_at ? ev : { ...ev, ends_at: next };
}

/** 다음 자정까지 ms — "오늘" 표시를 그때 갱신한다. */
export function msUntilMidnight(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next.getTime() - now.getTime();
}
