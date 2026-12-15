/**
 * 구글 캘린더(읽기 전용) — 화면과 떼어 둔 순수 함수들 (테스트: `google.test.ts`).
 *
 * 백엔드(`providers/gcal`)가 구글 일정을 위젯의 일정 모양으로 바꿔 보내므로, 여기서는
 * 상태를 화면 말로 옮기고 로컬 일정과 섞기만 한다.
 */
import { format } from "date-fns";
import { ko } from "date-fns/locale";
import type { SpanEvent } from "./span";

/** `gcal://status` / `gcal_status` */
export interface GcalStatus {
  client_id: string;
  has_secret: boolean;
  connected: boolean;
  login_in_progress: boolean;
  account: string;
  error: string | null;
  /** unix 초 */
  last_sync: number | null;
}

/** `gcal_list` 결과 */
export interface GcalList {
  events: SpanEvent[];
  /** 새로 읽지 못하고 예전 결과를 돌려줬다 */
  stale: boolean;
  error: string | null;
  /** 이 결과를 읽은 시각(unix 초) */
  fetched_at: number | null;
}

/** 읽기 전용 — 구글 일정은 끌거나 고치거나 지울 수 없다. */
export const isGoogle = (e: Pick<SpanEvent, "source">) => e.source === "google";

/** 연결 상태 칩: 끔(미연결) · 정상 · 읽는 중 · 문제 있음. */
export type ChipState = "off" | "ok" | "busy" | "warn";

export function chipState(status: GcalStatus | null, list: GcalList | null, loading: boolean): ChipState {
  if (!status) return "off";
  if (status.login_in_progress) return "busy";
  if (!status.connected) return status.error ? "warn" : "off";
  if (status.error || list?.error) return "warn";
  return loading ? "busy" : "ok";
}

export const CHIP_LABEL: Record<ChipState, string> = {
  off: "구글 캘린더 연결",
  ok: "구글 캘린더 연결됨",
  busy: "구글 캘린더 읽는 중",
  warn: "구글 캘린더에 문제가 있어요",
};

/** "방금" · "5분 전" · "3시간 전" · "2일 전". 시계가 뒤로 가 미래가 되어도 "방금". */
export function ago(unixSec: number, nowMs: number): string {
  const min = Math.floor((nowMs / 1000 - unixSec) / 60);
  if (min < 1) return "방금";
  if (min < 60) return `${min}분 전`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}시간 전`;
  return `${Math.floor(h / 24)}일 전`;
}

/**
 * 위젯 위쪽에 한 줄로 띄울 구글 쪽 알림. 없으면 null.
 * - 연결이 끊겼다(만료·거부) → 다시 연결하라
 * - 읽기에 실패했다 → 이유 + (있으면) 몇 분 전 데이터를 보여 주는 중인지
 */
export function googleNotice(status: GcalStatus | null, list: GcalList | null, nowMs: number): { text: string; action: "reconnect" | "retry" } | null {
  if (!status) return null;
  if (!status.connected) {
    return status.error && !status.login_in_progress ? { text: status.error, action: "reconnect" } : null;
  }
  if (!list?.error) return null;
  const old = list.fetched_at ? ` (${ago(list.fetched_at, nowMs)} 데이터 표시 중)` : "";
  return { text: `구글 일정을 못 불러왔어요: ${list.error}${old}`, action: "retry" };
}

/** 로컬 일정 뒤에 구글 일정을 붙인다 — 같은 날에서는 로컬(내가 만든 것)이 먼저 보인다. */
export function mergeEvents(local: SpanEvent[], google: SpanEvent[] | undefined, show: boolean): SpanEvent[] {
  return show && google?.length ? [...local, ...google] : local;
}

const d = (key: string) => new Date(`${key.slice(0, 10)}T00:00`);
const md = (key: string) => format(d(key), "M월 d일 (EEE)", { locale: ko });

/** 읽기 전용 보기의 시간 줄. */
export function whenLabel(ev: Pick<SpanEvent, "starts_at" | "ends_at" | "all_day">): string {
  const sameDay = ev.starts_at.slice(0, 10) === ev.ends_at.slice(0, 10);
  if (ev.all_day) return sameDay ? `${md(ev.starts_at)} 종일` : `${md(ev.starts_at)} ~ ${md(ev.ends_at)}`;
  const t = (s: string) => s.slice(11, 16);
  return sameDay
    ? `${md(ev.starts_at)} ${t(ev.starts_at)} ~ ${t(ev.ends_at)}`
    : `${md(ev.starts_at)} ${t(ev.starts_at)} ~ ${md(ev.ends_at)} ${t(ev.ends_at)}`;
}

/** 구글 Client ID 모양인지 (백엔드도 같은 검사를 한다 — 여기서는 버튼을 미리 끄려고). */
export const looksLikeClientId = (s: string) => /^[\w.-]+\.apps\.googleusercontent\.com$/.test(s.trim());
