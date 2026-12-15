import { useCallback, useLayoutEffect, useRef } from "react";

/** 묶음들의 내용 높이(첫 자식 위 ~ 마지막 자식 아래) 중 가장 큰 값 — 순수 함수, 테스트용 */
export function tallest(blocks: { top: number; bottom: number }[][]): number {
  let max = 0;
  for (const kids of blocks) {
    if (kids.length === 0) continue;
    max = Math.max(max, kids[kids.length - 1].bottom - kids[0].top);
  }
  return Math.ceil(max);
}

/**
 * 한 줄에 놓인 게이지들의 글자 묶음(`selector`) 높이를 **가장 긴 것**에 맞춘다 → `--text-h`.
 * 라벨이 좁은 칸에서 줄을 바꾸면 그 게이지만 글자 묶음이 길어져, 가운데 정렬된 게이지가 이웃보다
 * 위로 올라갔다. 높이를 맞추면 게이지와 라벨 윗선이 나란해지고, 묶음 전체는 그대로 가운데 선다.
 * 숫자를 추정하지 않고 그릴 때마다 실제 글자 높이를 잰다(값·온도 줄이 바뀌면 줄 수도 바뀐다).
 */
export function useEqualHeights<T extends HTMLElement>(selector: string): (el: T | null) => void {
  const row = useRef<T | null>(null);
  const ro = useRef<ResizeObserver | null>(null);
  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    const blocks = Array.from(el.querySelectorAll<HTMLElement>(selector)).map((b) =>
      Array.from(b.children as HTMLCollectionOf<HTMLElement>).map((k) => ({ top: k.offsetTop, bottom: k.offsetTop + k.offsetHeight })));
    const h = `${tallest(blocks)}px`;
    if (el.style.getPropertyValue("--text-h") !== h) el.style.setProperty("--text-h", h);
  }, [selector]);
  // 콜백 ref — 로딩 화면 뒤에 늦게 붙는 줄도 따라간다. 칸 너비가 바뀌면 줄바꿈이 달라지므로 다시 잰다
  const ref = useCallback((el: T | null) => {
    ro.current?.disconnect();
    ro.current = null;
    row.current = el;
    if (!el) return;
    measure();
    ro.current = new ResizeObserver(measure);
    ro.current.observe(el);
  }, [measure]);
  // 내용(값·온도 줄)이 바뀌는 렌더마다
  useLayoutEffect(measure);
  return ref;
}
