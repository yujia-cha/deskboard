import { useEffect, useSyncExternalStore } from "react";

/**
 * 지금 떠 있는 모달(다이얼로그) 수.
 *
 * 모달이 떠 있는 동안 두 가지가 달라져야 한다 (`App.tsx`):
 * - **히트 영역을 끈다.** 모달은 화면 전체를 덮는 배경을 깐다 — 위젯 사각형만 받으면
 *   배경을 눌렀을 때 클릭이 바탕화면으로 빠진다.
 * - **키보드를 쥔다** (`keyboardWanted`). Tab·Esc 를 받아야 하는데 0.25초 뒤 포커스가
 *   다른 앱으로 넘어가면 다이얼로그를 키보드로 다룰 수 없다.
 *
 * 컴포넌트는 `useModal(open)` 만 부르면 세어진다.
 */
let open = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function useOpenModals(): number {
  return useSyncExternalStore(subscribe, () => open);
}

export function useModal(active: boolean) {
  useEffect(() => {
    if (!active) return;
    open++;
    notify();
    return () => { open--; notify(); };
  }, [active]);
}

/**
 * Tab 으로 다음에 갈 칸. 끝에서 처음으로, 처음에서 끝으로 돈다 (포커스 가두기).
 * `current` 가 목록에 없으면(-1) 앞으로는 처음, 뒤로는 끝이다.
 * 칸이 없으면 -1.
 */
export function nextFocusIndex(count: number, current: number, backwards: boolean): number {
  if (count <= 0) return -1;
  if (current < 0) return backwards ? count - 1 : 0;
  return backwards ? (current - 1 + count) % count : (current + 1) % count;
}

/**
 * Tab 으로 닿는 요소. `tabindex="-1"` 은 뺀다 — 로빙 tabindex 를 쓰는 탭 목록(`components/Tabs`)에서
 * 고르지 않은 탭까지 Tab 순서에 끼면 탭 넷을 하나씩 지나야 내용에 닿는다.
 */
const NOT_SKIPPED = ':not([tabindex="-1"])';
export const FOCUSABLE = [
  "button:not([disabled])",
  "[href]",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]",
].map((sel) => sel + NOT_SKIPPED).join(", ");
