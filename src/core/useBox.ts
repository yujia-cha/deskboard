import { useCallback, useRef, useState } from "react";

/**
 * 요소의 **실제** 안쪽 크기(px, 내용 배율 제외 레이아웃 단위)를 잰다.
 *
 * 위젯 크기에서 다른 줄 높이를 숫자로 빼서 추정하던 곳을 대신한다 — 안의 요소는 상태마다
 * 바뀌므로(오류 문구, 목록 길이, 섹션 켜고 끔) 추정은 언젠가 어긋난다. 여기서는 레이아웃이
 * 정한 결과를 그대로 읽는다. 처음 그리기 전에는 `fallback` 을 준다.
 *
 * 콜백 ref 라서 보기 전환으로 요소가 바뀌어도 새 요소를 따라간다. 세 번째 값은 지금 붙어 있는
 * 요소를 실제로 쟀는지다 — 그 전 값(`fallback`, 또는 사라진 요소의 마지막 값)으로 판단하면 안 될 때 쓴다.
 * 네 번째 값은 화면 배율(화면 px ÷ 레이아웃 px, 위젯의 내용 zoom 포함) — "읽을 만한 크기로 들어가나" 를 볼 때 쓴다.
 */
export function useBox<T extends HTMLElement>(fallback: { w: number; h: number }): [(el: T | null) => void, { w: number; h: number }, boolean, number] {
  const [box, setBox] = useState(fallback);
  const [measured, setMeasured] = useState(false);
  const [scale, setScale] = useState(1);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) { setMeasured(false); return; }
    const read = () => {
      const w = el.clientWidth, h = el.clientHeight;
      setBox((b) => (b.w === w && b.h === h ? b : { w, h }));
      // getBoundingClientRect 는 CSS zoom 이 적용된 화면 크기, clientWidth 는 레이아웃 크기
      const sw = el.getBoundingClientRect().width;
      if (w > 0 && sw > 0) setScale(Math.round((sw / w) * 100) / 100);
      setMeasured(true);
    };
    read();
    ro.current = new ResizeObserver(read);
    ro.current.observe(el);
  }, []);
  return [ref, box, measured, scale];
}
