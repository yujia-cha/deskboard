import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { addDays, addMonths, format, isSameMonth, startOfMonth, startOfWeek, subMonths } from "date-fns";
import { ko } from "date-fns/locale";
import { useEvent } from "../../core/ipc";
import { showToast } from "../../core/toast";
import type { WidgetProps } from "../types";
import {
  dayKey, dragRange, eventsOnDay, keyToDate, layoutWeek, moveStart, msUntilMidnight, nudgeEnd, spanLabel,
  spanLength, validateEvent, type SpanEvent,
} from "./span";
import "./Calendar.css";

export interface CalendarSettings extends Record<string, unknown> {
  weekStartsMonday: boolean;
}

export type CalendarEvent = SpanEvent;

const COLORS = ["#7c9cff", "#58d68d", "#f5b041", "#ff6b6b", "#c39bd3", "#48c9b0"];

/** 날짜 숫자 줄 높이(px) — 막대는 그 아래부터 깐다. */
const NUM_H = 17;
/** 글자가 들어가는 막대 / 좁을 때의 얇은 선 (높이 + 줄 간격) */
const BAR_FULL = { h: 13, gap: 2 };
const BAR_THIN = { h: 3, gap: 2 };

function emptyEvent(day: Date): CalendarEvent {
  return { id: "", title: "", starts_at: `${dayKey(day)}T09:00`, ends_at: `${dayKey(day)}T10:00`, all_day: false, color: COLORS[0], note: "" };
}

function rangeEvent(start: string, end: string): CalendarEvent {
  return { id: "", title: "", starts_at: start, ends_at: end, all_day: true, color: COLORS[0], note: "" };
}

/** "오늘" — 자정이 지나면 스스로 바뀐다 (위젯은 며칠씩 떠 있다). */
function useToday(): string {
  const [today, setToday] = useState(() => dayKey(new Date()));
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const arm = () => {
      // 1초 여유 — 타이머가 자정 직전에 깨면 같은 날을 다시 읽는다
      t = setTimeout(() => { setToday(dayKey(new Date())); arm(); }, msUntilMidnight(new Date()) + 1000);
    };
    arm();
    return () => clearTimeout(t);
  }, []);
  return today;
}

/**
 * 막대 모양을 크기에서 정한다. 한 주 줄에 글자 막대가 하나도 안 들어가거나 폭이 좁으면
 * 얇은 선(점+연결선)으로 바꾼다 — 기간은 보이되 제목은 아래 목록에서 읽는다.
 */
function barMode(size: { w: number; h: number }, showList: boolean) {
  const gridH = size.h - 26 /* nav */ - 16 /* 요일 */ - (showList ? 76 : 0);
  const rowH = gridH / 6;
  const full = Math.max(0, Math.min(4, Math.floor((rowH - NUM_H) / (BAR_FULL.h + BAR_FULL.gap))));
  if (size.w >= 280 && full >= 1) return { thin: false, lanes: full, ...BAR_FULL };
  return { thin: true, lanes: 3, ...BAR_THIN };
}

export function Calendar({ settings, size }: WidgetProps<CalendarSettings>) {
  const [cursor, setCursor] = useState(() => startOfMonth(new Date()));
  const today = useToday();
  const [selected, setSelected] = useState(today);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<{ start: string; end: string } | null>(null);
  const drag = useRef<{ anchor: string; cur: string } | null>(null);

  const weekStartsOn = settings.weekStartsMonday ? 1 : 0;
  const gridStart = startOfWeek(cursor, { weekStartsOn });
  const weeks = Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(gridStart, w * 7 + d)));

  const reload = useCallback(async () => {
    const from = dayKey(gridStart), to = dayKey(addDays(gridStart, 42));
    try { setEvents(await invoke<CalendarEvent[]>("calendar_list", { from, to })); setError(null); }
    catch (e) { setError(`일정을 불러오지 못했어요: ${e}`); }
  }, [gridStart.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, [reload]);
  useEvent("calendar://changed", reload);

  const selectedEvents = eventsOnDay(events, selected);
  const showList = size.h >= 300;
  const bar = barMode(size, showList);

  const save = async () => {
    if (!editing) return;
    const invalid = validateEvent(editing);
    if (invalid) { setError(invalid); return; }
    setError(null);
    try { await invoke("calendar_upsert", { event: editing }); setEditing(null); }
    catch (e) { setError(String(e)); }
  };

  /** 묻지 않고 지우고 되돌리기를 준다 — 같은 id 로 다시 넣으면 그대로 돌아온다. */
  const remove = async (target: CalendarEvent) => {
    // 편집기에서 지웠다면 고치던 값이 아니라 저장돼 있던 값을 되살린다
    const saved = events.find((x) => x.id === target.id) ?? target;
    try {
      await invoke("calendar_delete", { id: target.id });
      if (editing?.id === target.id) setEditing(null);
      showToast({
        message: `'${saved.title}' 일정을 지웠어요`,
        action: { label: "되돌리기", run: () => { invoke("calendar_upsert", { event: saved }).catch((e) => setError(String(e))); } },
      });
    } catch (e) { setError(String(e)); }
  };

  // ── 끌어서 기간 고르기 ─────────────────────────────────────────────
  // 버튼마다 pointerenter 를 걸면 터치(암묵적 포인터 캡처)에서 안 온다 — 좌표로 칸을 찾는다.
  const onDayDown = (e: RPointerEvent, key: string) => {
    if (e.button !== 0) return;
    drag.current = { anchor: key, cur: key };
  };
  const onGridMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const key = (document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-day]") as HTMLElement | null)?.dataset.day;
    if (!key || key === d.cur) return;
    d.cur = key;
    setRange(d.anchor === key ? null : dragRange(d.anchor, key));
  };
  useEffect(() => {
    const up = () => {
      const d = drag.current;
      drag.current = null;
      if (!d) return;
      setRange(null);
      if (d.anchor === d.cur) return; // 제자리 = 클릭 (onClick 이 처리)
      const r = dragRange(d.anchor, d.cur);
      setSelected(r.start);
      setError(null);
      setEditing(rangeEvent(r.start, r.end));
    };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => { window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
  }, []);

  const openNew = (day: string) => { setError(null); setEditing(emptyEvent(keyToDate(day))); };
  const listError = error && !editing ? error : null;

  return (
    <div className="cal">
      <div className="cal-nav">
        <button onClick={() => setCursor(subMonths(cursor, 1))} aria-label="이전 달">‹</button>
        <button className="cal-month" onClick={() => { setCursor(startOfMonth(keyToDate(today))); setSelected(today); }}>
          {format(cursor, "yyyy년 M월", { locale: ko })}
        </button>
        <button onClick={() => setCursor(addMonths(cursor, 1))} aria-label="다음 달">›</button>
      </div>

      {listError && (
        <div className="cal-error" role="alert">
          {listError} <button onClick={reload}>다시 시도</button>
        </div>
      )}

      <div className="cal-dows">
        {weeks[0].map((d) => (
          <div key={d.getDay()} className={`cal-dow ${d.getDay() === 0 ? "sun" : d.getDay() === 6 ? "sat" : ""}`}>{format(d, "EEEEE", { locale: ko })}</div>
        ))}
      </div>

      <div className={`cal-weeks ${bar.thin ? "thin" : ""}`} onPointerMove={onGridMove}
        style={{ ["--lanes" as string]: bar.lanes, ["--bar-h" as string]: `${bar.h}px`, ["--bar-gap" as string]: `${bar.gap}px`, ["--num-h" as string]: `${NUM_H}px` }}>
        {weeks.map((week) => {
          const wk = dayKey(week[0]);
          const { segments, hidden } = layoutWeek(events, wk, bar.lanes);
          return (
            <div key={wk} className="cal-week">
              {week.map((d, col) => {
                const key = dayKey(d);
                const evs = eventsOnDay(events, key);
                const cls = ["cal-day",
                  isSameMonth(d, cursor) ? "" : "other",
                  key === today ? "today" : "",
                  key === selected ? "selected" : "",
                  range && range.start <= key && key <= range.end ? "in-range" : "",
                  d.getDay() === 0 ? "sun" : d.getDay() === 6 ? "sat" : "",
                ].join(" ");
                const label = `${format(d, "M월 d일 EEEE", { locale: ko })}${evs.length ? ` · 일정 ${evs.length}개` : ""}`;
                return (
                  <button key={key} data-day={key} className={cls} aria-label={label} aria-pressed={key === selected}
                    title={evs.map((e) => e.title).join("\n") || undefined}
                    onPointerDown={(e) => onDayDown(e, key)}
                    onClick={() => setSelected(key)}
                    onDoubleClick={() => { setSelected(key); openNew(key); }}>
                    <span className="cal-num">{d.getDate()}</span>
                    {hidden[col] > 0 && <span className="cal-more" aria-hidden>+{hidden[col]}</span>}
                  </button>
                );
              })}
              <div className="cal-bars" aria-hidden>
                {segments.map((s) => (
                  <div key={s.ev.id} className={`cal-bar ${s.fromPrev ? "from-prev" : ""} ${s.toNext ? "to-next" : ""}`}
                    style={{
                      left: `calc(${(s.col / 7) * 100}% + 2px)`, width: `calc(${(s.span / 7) * 100}% - 4px)`,
                      top: `calc(var(--num-h) + ${s.lane} * (var(--bar-h) + var(--bar-gap)))`,
                      background: s.ev.color || COLORS[0],
                    }}>
                    {!bar.thin && <>{s.fromPrev && "◂ "}{s.ev.title}{s.toNext && " ▸"}</>}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {showList && (
        <div className="cal-list">
          <div className="cal-list-head">
            <span>{format(keyToDate(selected), "M월 d일 (EEE)", { locale: ko })}</span>
            <button onClick={() => openNew(selected)}>＋ 일정</button>
          </div>
          {selectedEvents.length === 0 && !editing && <div className="dim">일정 없음 — 더블클릭하거나 여러 날을 끌어 추가</div>}
          {selectedEvents.map((e) => {
            const span = spanLabel(e, selected);
            return (
              <div key={e.id} className="cal-ev" role="button" tabIndex={0}
                onClick={() => { setError(null); setEditing(e); }}
                onKeyDown={(k) => { if (k.key === "Enter" || k.key === " ") { k.preventDefault(); setError(null); setEditing(e); } }}>
                <i style={{ background: e.color || COLORS[0] }} />
                {!span && <span className="cal-ev-time">{e.all_day ? "종일" : e.starts_at.slice(11, 16)}</span>}
                <span className="cal-ev-title">{e.title}{span && <span className="cal-ev-span"> · {span}</span>}</span>
                <button title="삭제" aria-label={`${e.title} 삭제`} onClick={(ev) => { ev.stopPropagation(); remove(e); }}>✕</button>
              </div>
            );
          })}
        </div>
      )}

      {editing && <Editor ev={editing} error={error} onChange={setEditing} onSave={save} onCancel={() => { setEditing(null); setError(null); }} onRemove={remove} />}
    </div>
  );
}

function Editor({ ev, error, onChange, onSave, onCancel, onRemove }: {
  ev: CalendarEvent; error: string | null;
  onChange: (e: CalendarEvent) => void; onSave: () => void; onCancel: () => void; onRemove: (e: CalendarEvent) => void;
}) {
  // 종료<시작은 저장을 누르기 전부터 보여 준다 — 제목이 비었다는 건 저장할 때만 말한다
  const reversed = ev.starts_at && ev.ends_at && ev.ends_at < ev.starts_at ? "종료가 시작보다 빠를 수 없어요" : null;
  const shown = reversed ?? error;
  const days = spanLength(ev);
  const type = ev.all_day ? "date" : "datetime-local";
  return (
    <div className="cal-editor" onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
      <input autoFocus placeholder="제목" aria-label="제목" value={ev.title}
        onChange={(e) => onChange({ ...ev, title: e.target.value })}
        onKeyDown={(e) => { if (e.key === "Enter") onSave(); }} />
      <label className="cal-row"><input type="checkbox" checked={ev.all_day}
        onChange={(e) => onChange({ ...ev, all_day: e.target.checked,
          starts_at: e.target.checked ? ev.starts_at.slice(0, 10) : `${ev.starts_at.slice(0, 10)}T09:00`,
          ends_at: e.target.checked ? ev.ends_at.slice(0, 10) : `${ev.ends_at.slice(0, 10)}T10:00` })} /> 종일</label>
      <div className="cal-row">
        <input type={type} aria-label="시작" value={ev.starts_at} onChange={(e) => onChange(moveStart(ev, e.target.value))} />
        <span>~</span>
        <input type={type} aria-label="종료" aria-invalid={!!reversed} value={ev.ends_at} onChange={(e) => onChange({ ...ev, ends_at: e.target.value })} />
      </div>
      <div className="cal-row cal-span">
        <span>{days}일</span>
        <button onClick={() => onChange(nudgeEnd(ev, -1))} disabled={days <= 1} aria-label="종료일 하루 앞당기기">−1일</button>
        <button onClick={() => onChange(nudgeEnd(ev, 1))} aria-label="종료일 하루 늦추기">+1일</button>
      </div>
      <div className="cal-row cal-colors">
        {COLORS.map((c, i) => <button key={c} className={ev.color === c ? "on" : ""} style={{ background: c }} aria-label={`색 ${i + 1}`} aria-pressed={ev.color === c} onClick={() => onChange({ ...ev, color: c })} />)}
      </div>
      <textarea placeholder="메모" aria-label="메모" rows={2} value={ev.note} onChange={(e) => onChange({ ...ev, note: e.target.value })} />
      {shown && <div className="cal-error" role="alert">⚠ {shown}</div>}
      <div className="cal-row cal-actions">
        {ev.id && <button className="danger" onClick={() => onRemove(ev)}>삭제</button>}
        <span style={{ flex: 1 }} />
        <button onClick={onCancel}>취소</button>
        <button className="primary" onClick={onSave} disabled={!!reversed}>저장</button>
      </div>
    </div>
  );
}
