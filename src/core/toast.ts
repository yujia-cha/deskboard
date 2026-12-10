import { create } from "zustand";

/**
 * 화면 아래 가운데에 잠깐 뜨는 알림 — 주로 "지웠어요 · 되돌리기".
 *
 * 하나만 보여 준다. 새 토스트가 오면 이전 것을 바로 바꾼다: 연달아 지운 위젯마다
 * 토스트가 쌓이면 무엇을 되돌리는지 알 수 없다. 대신 이전 토스트의 되돌리기는
 * 기회를 잃는다 — 이전 삭제는 그대로 확정된다.
 */
export interface Toast {
  id: number;
  message: string;
  action?: { label: string; run: () => void };
  /** 사라지기까지 ms. */
  ttl: number;
}

interface ToastState {
  current: Toast | null;
  show(t: Omit<Toast, "id" | "ttl"> & { ttl?: number }): number;
  dismiss(id?: number): void;
  /** 버튼을 눌렀다 — 동작을 실행하고 닫는다. 이미 닫힌 토스트면 아무것도 하지 않는다. */
  runAction(id: number): void;
}

export const TOAST_TTL = 5000;

let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

export const useToast = create<ToastState>((set, get) => ({
  current: null,
  show(t) {
    const toast: Toast = { id: ++seq, ttl: TOAST_TTL, ...t };
    clearTimeout(timer);
    set({ current: toast });
    timer = setTimeout(() => get().dismiss(toast.id), toast.ttl);
    return toast.id;
  },
  dismiss(id) {
    const cur = get().current;
    if (!cur || (id !== undefined && cur.id !== id)) return;
    clearTimeout(timer);
    set({ current: null });
  },
  runAction(id) {
    const cur = get().current;
    if (!cur || cur.id !== id) return;
    get().dismiss(id);
    cur.action?.run();
  },
}));

export const showToast = (t: Parameters<ToastState["show"]>[0]) => useToast.getState().show(t);

/**
 * 지금 떠 있는 토스트의 문구만 바꾼다 (되돌리기·남은 시간은 그대로).
 * 위젯의 삭제 단계가 `confirm()` 직후 "보관함에 넣었어요" 처럼 무엇이 남았는지 덧붙일 때 쓴다.
 * 떠 있는 토스트가 없으면 아무것도 하지 않는다.
 */
export function amendToast(message: (current: string) => string): void {
  const cur = useToast.getState().current;
  if (cur) useToast.setState({ current: { ...cur, message: message(cur.message) } });
}
