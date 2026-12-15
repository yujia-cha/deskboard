import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { addDays, addMonths, format, isSameMonth, startOfMonth, startOfWeek, subMonths } from "date-fns";
import { ko } from "date-fns/locale";
import { useEvent, useProviderData } from "../../core/ipc";
import { useBox } from "../../core/useBox";
import { useFitRest } from "../../core/useFitRest";
import { showToast } from "../../core/toast";
import { Dialog } from "../../components/Dialog";
import type { WidgetProps } from "../types";
import {
  agenda, dayKey, dragEvent, dragRange, eventsOnDay, keyToDate, layoutWeek, moveStart, msUntilMidnight, nudgeEnd,
  addDayKey, addExcept, detachOccurrence, isOccurrence, occKey, seriesOf, spanLabel, spanLength, toSeries, validateEvent,
  type BarDrag, type SpanEvent,
} from "./span";
import { CHIP_LABEL, chipState, googleNotice, isGoogle, mergeEvents, type GcalList, type GcalStatus } from "./google";
import { GoogleConnectDialog, GoogleEventDialog } from "./GoogleDialogs";
import { barMode, monthFits, NUM_H } from "./fit";
import "../../components/Fill.css";
import "./Calendar.css";

export interface CalendarSettings extends Record<string, unknown> {
  weekStartsMonday: boolean;
  /** auto = 작으면 다가오는 일정 목록, 크면 월간 */
  view: "auto" | "month" | "agenda";
  /** 구글 캘린더 일정을 함께 보인다 (연결은 앱 전체에 하나 — 위젯마다 보일지만 고른다) */
  showGoogle: boolean;
}

/** 구글 일정을 이 간격으로 다시 읽는다 — 다른 기기에서 바꾼 일정이 따라오도록. 백엔드 캐시(5분)와 맞춘다. */
const GOOGLE_REFRESH_MS = 5 * 60_000;

/**
 * 보기: 자동이면 월간을 먼저 그려 보고, **실제로 잰 주 줄**에 날짜 숫자와 얇은 막대 한 줄이
 * 안 들어가면 목록으로 바꾼다(`monthFits`). 예전엔 "크기 250×340 미만이면 목록" 이라는 숫자 문턱이라
 * 안의 요소나 내용 배율이 바뀌면 어긋났다. 목록으로 바꾼 크기를 기억해 두고, 카드가 그보다
 * 커졌을 때만 월간을 다시 시도한다 — 같은 크기에서 두 보기를 오가지 않는다.
 */

export type CalendarEvent = SpanEvent;

const COLORS = ["#7c9cff", "#58d68d", "#f5b041", "#ff6b6b", "#c39bd3", "#48c9b0"];


function emptyEvent(day: Date): CalendarEvent {
  return { id: "", title: "", starts_at: `${dayKey(day)}T09:00`, ends_at: `${dayKey(day)}T10:00`, all_day: false, color: COLORS[0], note: "", repeat: "", repeat_until: "", remind_min: -1 };
}

/** 끄는 중 보여 줄 회차 — 저장할 값(`dragEvent`, 원본 기준)이 아니라 **이 회차가** 어디로 가는지. */
function previewOf(occ: CalendarEvent, mode: BarDrag, from: string, to: string): CalendarEvent {
  const { series_starts_at, series_ends_at, ...plain } = occ;
  return { ...dragEvent(plain, mode, from, to), series_starts_at, series_ends_at };
}

/**
 * 반복 회차를 고치거나 지울 때 "이 일정만 / 모든 반복" 을 묻는 동안 들고 있는 값.
 * `occ` 는 목록에 있던 **원래** 회차다(날짜가 빠진 회차의 열쇠다).
 */
type ScopeAsk =
  | { kind: "save"; occ: CalendarEvent; edited: CalendarEvent }
  | { kind: "delete"; occ: CalendarEvent }
  | { kind: "drag"; occ: CalendarEvent; edited: CalendarEvent; mode: BarDrag; from: string; cur: string };

/** 다가오는 일정 목록이 보는 기간 (오늘부터). */
const AGENDA_DAYS = 31;

function rangeEvent(start: string, end: string): CalendarEvent {
  return { id: "", title: "", starts_at: start, ends_at: end, all_day: true, color: COLORS[0], note: "", repeat: "", repeat_until: "", remind_min: -1 };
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



export function Calendar({ settings, size }: WidgetProps<CalendarSettings>) {
  const [cursor, setCursor] = useState(() => startOfMonth(new Date()));
  const today = useToday();
  const [selected, setSelected] = useState(today);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  /** 편집기를 열 때의 회차 — 반복 회차면 저장할 때 범위를 묻는다. 새 일정이면 null. */
  const [origin, setOrigin] = useState<CalendarEvent | null>(null);
  const [scope, setScope] = useState<ScopeAsk | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<{ start: string; end: string } | null>(null);
  const drag = useRef<{ anchor: string; cur: string } | null>(null);
  /** 막대를 끄는 중 — 놓기 전까지는 미리보기(`preview`)만 바꾸고 저장하지 않는다. */
  const barDrag = useRef<{ occ: CalendarEvent; mode: BarDrag; from: string; cur: string } | null>(null);
  const [preview, setPreview] = useState<{ key: string; ev: CalendarEvent } | null>(null);
  // ── 구글 캘린더 (읽기 전용) ──
  const showGoogle = settings.showGoogle !== false; // 옛 저장값에는 키가 없다 → 보인다
  const gStatus = useProviderData<GcalStatus>("gcal://status", "gcal_status");
  const [gList, setGList] = useState<GcalList | null>(null);
  const [gLoading, setGLoading] = useState(false);
  const [gDialog, setGDialog] = useState(false);
  const [gView, setGView] = useState<CalendarEvent | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const weekStartsOn = settings.weekStartsMonday ? 1 : 0;
  const gridStart = startOfWeek(cursor, { weekStartsOn });
  const weeks = Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(gridStart, w * 7 + d)));

  const [rootRef, root] = useBox<HTMLDivElement>(size);
  const [weeksRef, weeksBox, weeksMeasured, weeksScale] = useBox<HTMLDivElement>({ w: size.w, h: size.h / 2 });
  /** 월간이 안 들어갔던 카드 크기 — 이보다 커지기 전에는 목록을 지킨다 */
  const [agendaAt, setAgendaAt] = useState<{ w: number; h: number } | null>(null);
  const autoView = agendaAt && root.w <= agendaAt.w && root.h <= agendaAt.h ? "agenda" : "month";
  const view = settings.view === "month" || settings.view === "agenda" ? settings.view : autoView;
  useLayoutEffect(() => {
    if (settings.view === "month" || settings.view === "agenda") return; // 고른 보기는 그대로
    if (view === "month" && weeksMeasured && !monthFits(weeksBox, weeksScale)) setAgendaAt(root);
    else if (view === "agenda" && agendaAt && (root.w > agendaAt.w || root.h > agendaAt.h)) setAgendaAt(null);
  }, [settings.view, view, weeksBox, weeksMeasured, weeksScale, root, agendaAt]);
  // 고른 날 목록: 통째로 들어갈 때만 — 안 들어가면 칸째 접고 그 높이를 달력이 가져간다
  const [restRef, restOff] = useFitRest<HTMLDivElement>();

  // 목록 보기는 오늘부터 한 달을 본다 — 이미 시작한 여러 날 일정도 겹침 조회로 함께 온다
  const [from, to] = view === "agenda"
    ? [today, addDayKey(today, AGENDA_DAYS)]
    : [dayKey(gridStart), dayKey(addDays(gridStart, 42))];
  const reload = useCallback(async () => {
    try { setEvents(await invoke<CalendarEvent[]>("calendar_list", { from, to })); setError(null); }
    catch (e) { setError(`일정을 불러오지 못했어요: ${e}`); }
  }, [from, to]);
  useEffect(() => { reload(); }, [reload]);
  useEvent("calendar://changed", reload);

  // 구글 일정은 로컬과 따로 읽는다 — 느리거나 실패해도 로컬 일정은 바로 보인다.
  // 같은 범위를 5분 안에 다시 물으면 백엔드가 캐시로 답한다(`force` 는 새로고침 버튼).
  const gConnected = !!gStatus?.connected;
  const reloadGoogle = useCallback(async (force = false) => {
    if (!showGoogle || !gConnected) { setGList(null); return; }
    setGLoading(true);
    try { setGList(await invoke<GcalList>("gcal_list", { from, to, force })); }
    catch (e) { setGList({ events: [], stale: true, error: String(e), fetched_at: null }); }
    finally { setGLoading(false); setNow(Date.now()); }
  }, [from, to, showGoogle, gConnected]);
  useEffect(() => { reloadGoogle(); }, [reloadGoogle]);
  useEvent("gcal://changed", useCallback(() => { reloadGoogle(); }, [reloadGoogle]));
  useEffect(() => {
    if (!showGoogle || !gConnected) return;
    const t = setInterval(() => reloadGoogle(), GOOGLE_REFRESH_MS);
    return () => clearInterval(t);
  }, [reloadGoogle, showGoogle, gConnected]);
  const gNotice = showGoogle ? googleNotice(gStatus, gList, now) : null;
  const gChip = chipState(gStatus, gList, gLoading);
  const all = mergeEvents(events, gList?.events, showGoogle && gConnected);

  // 끄는 동안에는 그 회차만 미리보기로 바꿔 그린다
  const shown = preview ? all.map((e) => (occKey(e) === preview.key ? preview.ev : e)) : all;
  const selectedEvents = eventsOnDay(shown, selected);
  const bar = barMode(weeksBox);

  const openEvent = (ev: CalendarEvent | null) => {
    if (ev && isGoogle(ev)) { setGView(ev); return; } // 구글 일정은 읽기 전용 보기로
    setError(null); setEditing(ev); setOrigin(ev);
  };
  const closeEditor = () => { setEditing(null); setOrigin(null); setError(null); };

  const save = async () => {
    if (!editing) return;
    const invalid = validateEvent(editing);
    if (invalid) { setError(invalid); return; }
    setError(null);
    let event = editing;
    if (origin && isOccurrence(origin)) {
      // 반복 규칙 자체를 바꿨으면 시리즈 이야기다 — 묻지 않는다
      const sameRule = (editing.repeat ?? "") === (origin.repeat ?? "") && (editing.repeat_until ?? "") === (origin.repeat_until ?? "");
      if (sameRule) { setScope({ kind: "save", occ: origin, edited: editing }); return; }
      event = toSeries(origin, editing);
    }
    try { await invoke("calendar_upsert", { event }); closeEditor(); }
    catch (e) { setError(String(e)); }
  };

  /** 지우기 — 반복 회차면 범위를 먼저 묻는다. */
  const remove = (target: CalendarEvent) => {
    // 편집기에서 지웠다면 고치던 값이 아니라 연 때의 회차를 본다
    const occ = origin && editing?.id === target.id ? origin : target;
    if (isOccurrence(occ)) { setScope({ kind: "delete", occ }); return; }
    removeAll(occ);
  };

  /** 묻지 않고 지우고 되돌리기를 준다 — 같은 id 로 다시 넣으면 그대로 돌아온다. */
  const removeAll = async (target: CalendarEvent) => {
    // 저장돼 있던 값을, 반복 회차면 원본을 되살린다
    const saved = seriesOf(events.find((x) => x.id === target.id) ?? target);
    try {
      // 백엔드가 실제로 지운 것(반복 원본 + 거기서 떼어 낸 회차)을 돌려준다 — 되돌리기는 그것을 그대로 넣는다.
      // 화면에 보이는 범위 밖의 떼어 낸 회차도 함께 돌아온다.
      const removed = await invoke<CalendarEvent[]>("calendar_delete", { id: target.id });
      const restore = removed.length ? removed : [saved];
      if (editing?.id === target.id) closeEditor();
      const extra = restore.length - 1;
      showToast({
        message: saved.repeat
          ? `'${saved.title}' 반복 일정을 모두 지웠어요${extra > 0 ? ` (따로 바꾼 ${extra}개 포함)` : ""}`
          : `'${saved.title}' 일정을 지웠어요`,
        action: { label: "되돌리기", run: () => {
          (async () => { for (const event of restore) await invoke("calendar_upsert", { event }); })().catch((e) => setError(String(e)));
        } },
      });
    } catch (e) { setError(String(e)); }
  };

  // ── 끌어서 기간 고르기 ─────────────────────────────────────────────
  // 버튼마다 pointerenter 를 걸면 터치(암묵적 포인터 캡처)에서 안 온다 — 좌표로 칸을 찾는다.
  const onDayDown = (e: RPointerEvent, key: string) => {
    if (e.button !== 0) return;
    drag.current = { anchor: key, cur: key };
  };
  /** 포인터 밑 날짜 — 막대가 칸을 덮고 있어도 그 아래 칸을 찾는다. */
  const dayAt = (x: number, y: number) =>
    (document.elementsFromPoint(x, y).find((el) => (el as HTMLElement).dataset?.day) as HTMLElement | undefined)?.dataset.day;
  const onGridMove = (e: RPointerEvent) => {
    const b = barDrag.current;
    if (b) {
      const key = dayAt(e.clientX, e.clientY);
      if (!key || key === b.cur) return;
      b.cur = key;
      setPreview({ key: occKey(b.occ), ev: previewOf(b.occ, b.mode, b.from, key) });
      return;
    }
    const d = drag.current;
    if (!d) return;
    const key = dayAt(e.clientX, e.clientY);
    if (!key || key === d.cur) return;
    d.cur = key;
    setRange(d.anchor === key ? null : dragRange(d.anchor, key));
  };
  const onBarDown = (e: RPointerEvent, occ: CalendarEvent, mode: BarDrag) => {
    if (e.button !== 0) return;
    e.stopPropagation(); // 칸의 기간 고르기가 시작되지 않게
    if (isGoogle(occ)) { setGView(occ); return; } // 구글 일정은 끌지 않는다 — 누르면 보기
    const at = dayAt(e.clientX, e.clientY);
    if (!at) return;
    barDrag.current = { occ, mode, from: at, cur: at };
  };

  /** 막대를 놓았다 — 제자리면 편집기를 열고, 옮겼으면 저장하고 되돌리기를 준다. 반복 회차면 범위를 묻는다. */
  const finishBarDrag = useCallback(async (b: { occ: CalendarEvent; mode: BarDrag; from: string; cur: string }) => {
    if (b.from === b.cur) { setError(null); setEditing(b.occ); setOrigin(b.occ); return; }
    if (isOccurrence(b.occ)) {
      // 미리보기는 고를 때까지 그대로 둔다 — 어디로 옮기려는지 보면서 고른다
      setScope({ kind: "drag", edited: previewOf(b.occ, b.mode, b.from, b.cur), ...b });
      return;
    }
    const before = seriesOf(b.occ);
    const next = dragEvent(b.occ, b.mode, b.from, b.cur);
    try {
      await invoke("calendar_upsert", { event: next });
      showToast({
        message: b.mode === "move" ? `'${before.title}' 일정을 옮겼어요` : `'${before.title}' 기간을 바꿨어요`,
        action: { label: "되돌리기", run: () => { invoke("calendar_upsert", { event: before }).catch((e) => setError(String(e))); } },
      });
    } catch (e) { setError(String(e)); }
    finally { setPreview(null); }
  }, []);

  useEffect(() => {
    const up = () => {
      const b = barDrag.current;
      barDrag.current = null;
      if (b) { finishBarDrag(b); if (b.from === b.cur) setPreview(null); return; }
      const d = drag.current;
      drag.current = null;
      if (!d) return;
      setRange(null);
      if (d.anchor === d.cur) return; // 제자리 = 클릭 (onClick 이 처리)
      const r = dragRange(d.anchor, d.cur);
      setSelected(r.start);
      setError(null);
      setEditing(rangeEvent(r.start, r.end));
      setOrigin(null);
    };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => { window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
  }, [finishBarDrag]);

  /** 범위를 골랐다 — `only` = 이 일정만. 모든 반복은 원본 하나를 고치거나 지운다. */
  const applyScope = async (s: ScopeAsk, only: boolean) => {
    setScope(null);
    const before = seriesOf(s.occ);
    const undo = (run: () => Promise<unknown>) => ({ label: "되돌리기", run: () => { run().catch((e) => setError(String(e))); } });
    try {
      if (s.kind === "delete") {
        if (!only) { await removeAll(s.occ); return; }
        await invoke("calendar_upsert", { event: { ...before, repeat_except: addExcept(before.repeat_except, s.occ.starts_at) } });
        if (editing?.id === s.occ.id) closeEditor();
        showToast({ message: `'${before.title}' 이 날 일정만 지웠어요`, action: undo(() => invoke("calendar_upsert", { event: before })) });
        return;
      }
      if (only) {
        const { series, single } = detachOccurrence(s.occ, s.edited);
        const saved = await invoke<CalendarEvent>("calendar_detach", { series, single });
        showToast({
          message: `'${before.title}' 이 날 일정만 바꿨어요`,
          action: undo(async () => { await invoke("calendar_delete", { id: saved.id }); await invoke("calendar_upsert", { event: before }); }),
        });
      } else {
        const next = s.kind === "drag" ? dragEvent(s.occ, s.mode, s.from, s.cur) : toSeries(s.occ, s.edited);
        await invoke("calendar_upsert", { event: next });
        if (s.kind === "drag") showToast({ message: `'${before.title}' 반복 일정을 모두 옮겼어요`, action: undo(() => invoke("calendar_upsert", { event: before })) });
      }
      if (s.kind === "save") closeEditor();
    } catch (e) { setError(String(e)); }
    finally { setPreview(null); }
  };
  const cancelScope = () => { setScope(null); setPreview(null); };

  const openNew = (day: string) => openEvent(emptyEvent(keyToDate(day)));
  const listError = error && !editing ? error : null;
  const googleChip = showGoogle && (
    <button type="button" className={`cal-gchip ${gChip}`} onClick={() => setGDialog(true)}
      aria-label={CHIP_LABEL[gChip]} title={CHIP_LABEL[gChip]} aria-busy={gChip === "busy"}>
      G<i aria-hidden />
    </button>
  );
  const googleBanner = gNotice && (
    <div className="cal-error" role="alert">
      {gNotice.text}{" "}
      {gNotice.action === "retry"
        ? <button onClick={() => reloadGoogle(true)} disabled={gLoading}>다시 시도</button>
        : <button onClick={() => setGDialog(true)}>다시 연결</button>}
    </div>
  );
  const googleDialogs = <>
    {gDialog && <GoogleConnectDialog status={gStatus} onClose={() => setGDialog(false)} onRefresh={() => reloadGoogle(true)} />}
    {gView && <GoogleEventDialog ev={gView} onClose={() => setGView(null)} />}
  </>;
  const editor = editing && <Editor ev={editing} error={error} onChange={setEditing} onSave={save} onCancel={closeEditor} onRemove={remove} />;
  const scopeDialog = scope && (
    <Dialog
      title={scope.kind === "delete" ? "반복 일정 지우기" : "반복 일정 바꾸기"}
      description={`'${scope.occ.title}' 은(는) 반복 일정이에요. ${scope.occ.starts_at.slice(5, 10).replace("-", "/")} 일정만 ${scope.kind === "delete" ? "지울까요" : "바꿀까요"}, 모든 반복에 적용할까요?`}
      onClose={cancelScope}
      initialFocus=".primary"
      actions={<>
        <button type="button" onClick={cancelScope}>취소</button>
        <button type="button" className={scope.kind === "delete" ? "danger" : undefined} onClick={() => applyScope(scope, false)}>모든 반복</button>
        <button type="button" className="primary" onClick={() => applyScope(scope, true)}>이 일정만</button>
      </>}
    />
  );

  if (view === "agenda") {
    // 몇 개를 보일지 높이로 세지 않는다 — 넉넉히 그리고 목록이 스크롤한다 (구글 일정 포함)
    const items = agenda(all, today, 30);
    return (
      <div className="cal cal-agenda" ref={rootRef}>
        <div className="cal-list-head">
          <span>다가오는 일정</span>
          <span className="cal-head-actions">
            {googleChip}
            <button onClick={() => openNew(today)} aria-label="일정 추가">＋</button>
          </span>
        </div>
        {listError && <div className="cal-error" role="alert">{listError} <button onClick={reload}>다시 시도</button></div>}
        {googleBanner}
        {items.length === 0 && !listError && <div className="dim">앞으로 {AGENDA_DAYS}일 동안 일정이 없어요</div>}
        <ul className="cal-agenda-list">
          {items.map(({ ev, when, ongoing }) => (
            <li key={occKey(ev)}>
              <button className={`cal-agenda-item ${ongoing ? "ongoing" : ""}`} onClick={() => openEvent(ev)}>
                <i style={{ background: ev.color || COLORS[0] }} />
                <span className="cal-agenda-when">{when}</span>
                <span className="cal-agenda-title">{ev.repeat && <span aria-label="반복">↻ </span>}{ev.title}</span>
                {isGoogle(ev) && <span className="cal-gbadge" aria-label="구글 일정">G</span>}
              </button>
            </li>
          ))}
        </ul>
        {editor}
        {scopeDialog}
        {googleDialogs}
      </div>
    );
  }

  return (
    <div className="cal" ref={rootRef}>
      <div className="cal-nav">
        <button onClick={() => setCursor(subMonths(cursor, 1))} aria-label="이전 달">‹</button>
        <button className="cal-month" onClick={() => { setCursor(startOfMonth(keyToDate(today))); setSelected(today); }}>
          {format(cursor, "yyyy년 M월", { locale: ko })}
        </button>
        <button onClick={() => setCursor(addMonths(cursor, 1))} aria-label="다음 달">›</button>
        {googleChip}
      </div>

      {listError && (
        <div className="cal-error" role="alert">
          {listError} <button onClick={reload}>다시 시도</button>
        </div>
      )}
      {googleBanner}

      <div className="cal-dows">
        {weeks[0].map((d) => (
          <div key={d.getDay()} className={`cal-dow ${d.getDay() === 0 ? "sun" : d.getDay() === 6 ? "sat" : ""}`}>{format(d, "EEEEE", { locale: ko })}</div>
        ))}
      </div>

      <div ref={weeksRef} className={`cal-weeks ${bar.thin ? "thin" : ""}`} onPointerMove={onGridMove}
        style={{ ["--lanes" as string]: bar.lanes, ["--bar-h" as string]: `${bar.h}px`, ["--bar-gap" as string]: `${bar.gap}px`, ["--num-h" as string]: `${NUM_H}px` }}>
        {weeks.map((week) => {
          const wk = dayKey(week[0]);
          const { segments, hidden } = layoutWeek(shown, wk, bar.lanes);
          return (
            <div key={wk} className="cal-week">
              {week.map((d, col) => {
                const key = dayKey(d);
                const evs = eventsOnDay(shown, key);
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
              {/* 막대: 몸통을 끌면 이동, 양 끝을 끌면 기간 조절, 그냥 누르면 편집. 키보드로는 아래 목록·편집기에서 같은 일을 한다. */}
              <div className="cal-bars" aria-hidden>
                {segments.map((s) => (
                  <div key={occKey(s.ev)}
                    className={`cal-bar ${s.fromPrev ? "from-prev" : ""} ${s.toNext ? "to-next" : ""} ${preview?.ev === s.ev ? "dragging" : ""} ${isGoogle(s.ev) ? "google" : ""}`}
                    title={bar.thin ? undefined : isGoogle(s.ev) ? `${s.ev.title} — 구글 일정 (읽기 전용)` : `${s.ev.title} — 끌어서 옮기기, 끝을 끌어 기간 조절`}
                    onPointerDown={bar.thin ? undefined : (e) => onBarDown(e, s.ev, "move")}
                    style={{
                      left: `calc(${(s.col / 7) * 100}% + 2px)`, width: `calc(${(s.span / 7) * 100}% - 4px)`,
                      top: `calc(var(--num-h) + ${s.lane} * (var(--bar-h) + var(--bar-gap)))`,
                      background: s.ev.color || COLORS[0],
                    }}>
                    {!bar.thin && <>
                      {!s.fromPrev && !isGoogle(s.ev) && <span className="cal-bar-grip start" onPointerDown={(e) => onBarDown(e, s.ev, "start")} />}
                      {s.fromPrev && "◂ "}{s.ev.repeat ? "↻ " : ""}{s.ev.title}{s.toNext && " ▸"}
                      {!s.toNext && !isGoogle(s.ev) && <span className="cal-bar-grip end" onPointerDown={(e) => onBarDown(e, s.ev, "end")} />}
                    </>}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* 고른 날의 일정 — 높이 문턱 대신 `.fit-rest`: 들어갈 자리가 있을 때만(Fill.css) */}
      <div ref={restRef} className={`fit-rest ${restOff ? "fit-rest-off" : ""}`}>
        <div className="cal-list">
          <div className="cal-list-head">
            <span>{format(keyToDate(selected), "M월 d일 (EEE)", { locale: ko })}</span>
            <button onClick={() => openNew(selected)}>＋ 일정</button>
          </div>
          {selectedEvents.length === 0 && !editing && <div className="dim">일정 없음 — 더블클릭하거나 여러 날을 끌어 추가</div>}
          {selectedEvents.map((e) => {
            const span = spanLabel(e, selected);
            return (
              <div key={occKey(e)} className="cal-ev" role="button" tabIndex={0}
                onClick={() => openEvent(e)}
                onKeyDown={(k) => { if (k.key === "Enter" || k.key === " ") { k.preventDefault(); openEvent(e); } }}>
                <i style={{ background: e.color || COLORS[0] }} />
                {!span && <span className="cal-ev-time">{e.all_day ? "종일" : e.starts_at.slice(11, 16)}</span>}
                <span className="cal-ev-title">{e.repeat && <span aria-label="반복">↻ </span>}{e.title}{span && <span className="cal-ev-span"> · {span}</span>}</span>
                {isGoogle(e)
                  ? <span className="cal-gbadge" aria-label="구글 일정 (읽기 전용)" title={e.calendar_name}>G</span>
                  : <button title="삭제" aria-label={`${e.title} 삭제`} onClick={(ev) => { ev.stopPropagation(); remove(e); }}>✕</button>}
              </div>
            );
          })}
        </div>
      </div>

      {editor}
      {scopeDialog}
      {googleDialogs}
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
      <div className="cal-row">
        <label className="cal-field">반복
          <select value={ev.repeat ?? ""} onChange={(e) => onChange({ ...ev, repeat: e.target.value, repeat_until: e.target.value ? ev.repeat_until ?? "" : "" })}>
            {REPEATS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        </label>
        <label className="cal-field">알림
          <select value={String(ev.remind_min ?? -1)} onChange={(e) => onChange({ ...ev, remind_min: Number(e.target.value) })}>
            {remindOptions(ev).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        </label>
      </div>
      {ev.repeat && (
        <div className="cal-row cal-repeat-note">
          <label className="cal-field">끝나는 날
            <input type="date" aria-label="반복 끝나는 날" value={ev.repeat_until ?? ""} min={ev.starts_at.slice(0, 10)}
              onChange={(e) => onChange({ ...ev, repeat_until: e.target.value })} />
          </label>
          <span className="dim">{ev.id ? "바꾸면 모든 회차에 적용돼요" : "비우면 계속 반복해요"}</span>
        </div>
      )}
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

const REPEATS: [string, string][] = [["", "안 함"], ["daily", "매일"], ["weekly", "매주"], ["monthly", "매월"], ["yearly", "매년"]];

/**
 * 알림 고르기 — 종일 일정은 "그날 오전 9시" 기준이라 분 단위 선택지가 뜻이 없다.
 * 지금 값이 목록에 없으면(종일 ↔ 시간 전환 등) 그 값도 보여 줘 몰래 바뀌지 않게 한다.
 */
function remindOptions(ev: CalendarEvent): [string, string][] {
  const opts: [number, string][] = ev.all_day
    ? [[-1, "없음"], [0, "당일 오전 9시"], [1440, "하루 전 오전 9시"], [10080, "일주일 전 오전 9시"]]
    : [[-1, "없음"], [0, "시작할 때"], [10, "10분 전"], [30, "30분 전"], [60, "1시간 전"], [1440, "하루 전"]];
  const cur = ev.remind_min ?? -1;
  if (!opts.some(([v]) => v === cur)) opts.push([cur, `${cur}분 전`]);
  return opts.map(([v, l]) => [String(v), l]);
}
