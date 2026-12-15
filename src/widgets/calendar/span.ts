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
  /** "" | daily | weekly | monthly | yearly — 회차는 백엔드가 펼쳐 준다. */
  repeat?: string;
  /** 반복 종료일(그날 시작하는 회차까지). "" = 끝없이 */
  repeat_until?: string;
  /** 시작 몇 분 전 알림. -1 = 없음. 종일은 그날 오전 9시 기준 */
  remind_min?: number;
  /** 반복에서 빠진 회차의 시작일들(쉼표 구분) — "이 일정만" 고치거나 지운 회차 */
  repeat_except?: string;
  /** "이 일정만" 으로 떼어 낸 회차면 원본 반복의 id (원본을 지우면 함께 지워진다) */
  detached_from?: string;
  /** 반복 회차일 때만 — 원본의 시작·종료 */
  series_starts_at?: string;
  series_ends_at?: string;
  /** "google" = 구글 캘린더에서 읽어 온 일정(읽기 전용). 로컬 일정은 비어 있다. */
  source?: string;
  /** 구글 일정을 구글 캘린더에서 여는 링크 (https 만 온다) */
  html_link?: string;
  /** 구글 일정이 속한 캘린더 이름 */
  calendar_name?: string;
}

/** 화면에서 회차를 가리키는 열쇠 — 반복 회차는 id 가 같으므로 시작을 붙인다. */
export const occKey = (e: Pick<SpanEvent, "id" | "starts_at">) => `${e.id}@${e.starts_at}`;

/** 회차 → 저장할 원본. 반복이 아니면 그대로. */
export function seriesOf<E extends SpanEvent>(e: E): E {
  if (!e.series_starts_at || !e.series_ends_at) return e;
  const { series_starts_at, series_ends_at, ...rest } = e;
  return { ...rest, starts_at: series_starts_at, ends_at: series_ends_at } as E;
}

/** 반복 회차인가 — 고치거나 지울 때 "이 일정만 / 모든 반복" 을 묻는다. */
export const isOccurrence = (e: SpanEvent) => !!e.repeat && !!e.series_starts_at;

/** 빠진 회차 목록에 날짜 하나를 더한다 (정렬·중복 제거). */
export function addExcept(list: string | undefined, day: string): string {
  const set = new Set((list ?? "").split(",").map((d) => d.trim()).filter(Boolean));
  set.add(day.slice(0, 10));
  return [...set].sort().join(",");
}

function stripSeries<E extends SpanEvent>(e: E): E {
  const { series_starts_at: _a, series_ends_at: _b, ...rest } = e;
  return rest as E;
}

/**
 * 회차를 고친 값 → 시리즈 전체에 적용할 원본. 회차가 원본에서 떨어진 날 수만큼 되돌린다 —
 * 3번째 회차를 하루 늦추면 원본도 하루 늦춰져 모든 회차가 하루씩 밀린다.
 */
export function toSeries<E extends SpanEvent>(occ: E, edited: E): E {
  const offset = occ.series_starts_at ? daysBetween(occ.series_starts_at, occ.starts_at) : 0;
  const back = (s: string) => addDayKey(s, -offset) + s.slice(10);
  const next = { ...stripSeries(edited), starts_at: back(edited.starts_at), ends_at: back(edited.ends_at) };
  return carrySeriesDates(seriesOf(occ), next);
}

/**
 * 반복 원본을 며칠 옮겼으면 **빠진 회차 날짜와 끝나는 날도 같은 날 수만큼** 옮긴다.
 *
 * 안 그러면 (1) "이 일정만" 지우거나 바꾼 회차의 날짜가 더 이상 회차와 맞지 않아 옮긴 자리에
 * 회차가 되살아나 떼어 낸 일정과 겹치고, (2) 끝나는 날이 그대로라 마지막 회차가 조용히 빠지거나
 * 끝나는 날을 넘겨 옮기면 저장이 거부된다.
 * 사용자가 편집기에서 직접 바꾼 값(원본과 다른 값)은 건드리지 않는다.
 */
export function carrySeriesDates<E extends SpanEvent>(original: E, next: E): E {
  if (!next.repeat) return next;
  const delta = daysBetween(original.starts_at, next.starts_at);
  if (delta === 0) return next;
  const out = { ...next };
  if ((next.repeat_except ?? "") === (original.repeat_except ?? "") && next.repeat_except) {
    out.repeat_except = next.repeat_except.split(",").map((d) => d.trim()).filter(Boolean)
      .map((d) => addDayKey(d, delta)).sort().join(",");
  }
  if (next.repeat_until && next.repeat_until === original.repeat_until) {
    out.repeat_until = addDayKey(next.repeat_until, delta);
  }
  return out;
}

/**
 * "이 일정만" — 원본에는 이 회차의 날짜를 빠진 회차로 더하고, 고친 값은 반복 없는 새 일정으로 떼어 낸다.
 * 날짜는 회차가 **원래 있던** 날(`occ`)로 센다 — 고친 값의 날짜를 쓰면 옮긴 회차가 원래 자리에 남는다.
 */
export function detachOccurrence<E extends SpanEvent>(occ: E, edited: E): { series: E; single: E } {
  const series = seriesOf(occ);
  return {
    series: { ...series, repeat_except: addExcept(series.repeat_except, occ.starts_at) },
    single: { ...stripSeries(edited), id: "", repeat: "", repeat_until: "", repeat_except: "" },
  };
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

/** 막대 끌기 — 몸통은 기간째 옮기고, 끝은 그쪽 날만 옮긴다. */
export type BarDrag = "move" | "start" | "end";

/**
 * 막대를 `from` 날에서 잡아 `to` 날에 놓았을 때의 새 일정.
 * 반복 회차를 끌면 **시리즈 전체**가 같은 날 수만큼 움직인다 (원본 날짜에 같은 차이를 더한다).
 * 끝을 끌어 반대쪽 끝을 넘으면 하루짜리에서 멈춘다 — 뒤집히지 않는다.
 * 시각은 그대로 둔다 (날짜만 바꾼다).
 */
export function dragEvent<E extends SpanEvent>(occ: E, mode: BarDrag, from: string, to: string): E {
  return carrySeriesDates(seriesOf(occ), dragDates(occ, mode, from, to));
}

function dragDates<E extends SpanEvent>(occ: E, mode: BarDrag, from: string, to: string): E {
  const delta = daysBetween(from, to);
  const base = seriesOf(occ);
  if (delta === 0) return base;
  const shift = (s: string, n: number) => addDayKey(s, n) + s.slice(10);
  if (mode === "move") return { ...base, starts_at: shift(base.starts_at, delta), ends_at: shift(base.ends_at, delta) };
  const len = spanLength(occ) - 1; // 회차가 차지하는 추가 날 수
  if (mode === "start") {
    const d = Math.min(delta, len);
    let starts_at = shift(base.starts_at, d);
    // 같은 날이 되면 시각이 거꾸로일 수 있다 — 종료 시각을 시작에 맞춘다
    const ends_at = base.ends_at < starts_at ? starts_at : base.ends_at;
    if (!base.all_day && starts_at > ends_at) starts_at = ends_at;
    return { ...base, starts_at, ends_at };
  }
  const d = Math.max(delta, -len);
  const ends_at = shift(base.ends_at, d);
  return { ...base, ends_at: ends_at < base.starts_at ? base.starts_at : ends_at };
}

export interface AgendaItem<E> {
  ev: E;
  /** "진행 중 · 2일 남음" / "오늘 14:00" / "12/17 (목)" 등 왼쪽 설명 */
  when: string;
  ongoing: boolean;
}

const WD = ["일", "월", "화", "수", "목", "금", "토"];

/**
 * 다가오는 일정 목록 — 작은 위젯용.
 * 이미 시작했지만 안 끝난 여러 날 일정이 맨 위("진행 중 · N일 남음", 오늘 끝나면 "오늘까지"),
 * 그다음 오늘 이후 시작하는 것을 시작 순으로. 지난 것은 뺀다.
 */
export function agenda<E extends SpanEvent>(events: E[], today: string, limit: number): AgendaItem<E>[] {
  const md = (k: string) => `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))} (${WD[keyToDate(k).getDay()]})`;
  const dayWord = (k: string) => (k === today ? "오늘" : k === addDayKey(today, 1) ? "내일" : md(k));
  const ongoing: AgendaItem<E>[] = [];
  const upcoming: AgendaItem<E>[] = [];
  for (const ev of events) {
    const { start, end } = eventDays(ev);
    if (end < today) continue;
    if (start < today) {
      const left = daysBetween(today, end);
      ongoing.push({ ev, ongoing: true, when: left === 0 ? "진행 중 · 오늘까지" : `진행 중 · ${left}일 남음` });
    } else {
      const time = ev.all_day ? (spanLength(ev) > 1 ? `${spanLength(ev)}일` : "종일") : ev.starts_at.slice(11, 16);
      upcoming.push({ ev, ongoing: false, when: `${dayWord(start)} ${time}` });
    }
  }
  const byStart = (a: AgendaItem<E>, b: AgendaItem<E>) => a.ev.starts_at.localeCompare(b.ev.starts_at) || a.ev.title.localeCompare(b.ev.title);
  return [...ongoing.sort(byStart), ...upcoming.sort(byStart)].slice(0, Math.max(0, limit));
}
