import { useLayoutEffect, useRef } from "react";
import { useToast } from "../core/toast";
import { useSettings } from "../core/settings";
import "./Toasts.css";

/**
 * 화면 아래 가운데의 토스트 (`core/toast.ts`). 하나만 뜬다.
 *
 * 위젯 사각형 밖에 그려지므로 **히트 영역을 따로 등록한다** — 안 그러면 잠금 상태에서
 * "되돌리기" 를 누른 클릭이 바탕화면으로 빠진다.
 */
export function Toasts() {
  const toast = useToast((s) => s.current);
  const runAction = useToast((s) => s.runAction);
  const dismiss = useToast((s) => s.dismiss);
  const setOverlayRect = useSettings((s) => s.setOverlayRect);
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!toast || !el) { setOverlayRect("toast", null); return; }
    const r = el.getBoundingClientRect();
    setOverlayRect("toast", { x: r.left, y: r.top, w: r.width, h: r.height });
  }, [toast, setOverlayRect]);

  // 스크린 리더는 role=status 영역이 **바뀔 때** 읽는다 — 영역 자체는 늘 두고 내용만 바꾼다.
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {toast && (
        <div ref={ref} className="toast" key={toast.id}>
          <span>{toast.message}</span>
          {toast.action && <button className="toast-action" onClick={() => runAction(toast.id)}>{toast.action.label}</button>}
          <button className="toast-close" aria-label="알림 닫기" onClick={() => dismiss(toast.id)}>✕</button>
        </div>
      )}
    </div>
  );
}
