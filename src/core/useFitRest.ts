import { useCallback, useLayoutEffect, useRef, useState } from "react";

/** 판정만 떼어 낸 순수 함수 — 테스트용. 자식 사각형 중 하나라도 칸의 첫 열 안에 있으면 "들어간다". */
export function anyChildFits(rest: { left: number; right: number }, kids: { left: number; width: number }[]): boolean {
  return kids.some((k) => k.width > 0 && k.left < rest.left + (rest.right - rest.left) / 2);
}

/**
 * `.fit-rest` 칸을 **통째로** 접는다. CSS 의 column wrap 은 안 맞는 자식을 밀어내지만 칸 자체는
 * 남아 빈 띠가 생긴다. 그래서 자식이 하나도 첫 열에 남지 않으면 칸을 숨기고(`hidden`) 그 높이를
 * 주인공에게 돌려준다. 숨긴 뒤에는 잴 수 없으므로 그때의 부모 높이를 기억했다가 부모가 그보다
 * 커지면 다시 보여 본다 — 같은 크기에서 보였다 숨었다 하지 않는다.
 */
export function useFitRest<T extends HTMLElement>(): [(el: T | null) => void, boolean] {
  const elRef = useRef<T | null>(null);
  const ro = useRef<ResizeObserver | null>(null);
  const [offAt, setOffAt] = useState<number | null>(null);

  const check = useCallback(() => {
    const el = elRef.current;
    const parentH = el?.parentElement?.clientHeight ?? 0;
    if (!el) return;
    setOffAt((off) => {
      if (off !== null) return parentH > off ? null : off;
      const kids = Array.from(el.children) as HTMLElement[];
      if (kids.length === 0) return null;
      const r = el.getBoundingClientRect();
      const fits = anyChildFits(r, kids.map((k) => k.getBoundingClientRect()));
      return fits ? null : parentH;
    });
  }, []);

  const ref = useCallback((el: T | null) => {
    ro.current?.disconnect();
    ro.current = null;
    elRef.current = el;
    if (!el) return;
    ro.current = new ResizeObserver(check);
    ro.current.observe(el);
    if (el.parentElement) ro.current.observe(el.parentElement);
  }, [check]);

  // 자식 내용이 바뀌어도(목록 길이, 오류 문구) 칸 크기는 그대로일 수 있어 그릴 때마다 다시 본다
  useLayoutEffect(check);
  useLayoutEffect(() => () => ro.current?.disconnect(), []);
  return [ref, offAt !== null];
}
