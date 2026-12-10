import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { FOCUSABLE, nextFocusIndex, useModal } from "../core/modal";
import "./Dialog.css";

/**
 * 모달 다이얼로그 — 확인·선택 단계는 모두 이것을 쓴다 (네이티브 `confirm()` 대신).
 *
 * - 열리면 포커스가 다이얼로그 안으로 들어온다 (`initialFocus` 선택자 → 없으면 첫 칸).
 * - Tab 은 다이얼로그 안에서만 돈다. Esc·배경 클릭은 `onClose`.
 * - 닫히면 열기 전에 포커스가 있던 곳으로 돌려준다.
 * - 떠 있는 동안 히트 영역을 끄고 키보드를 쥔다 (`core/modal.ts`).
 *
 * Esc 는 여기서 멈춘다 — 위로 올라가면 `App.tsx` 가 편집 모드까지 잠가 버린다.
 */
export function Dialog({ title, description, children, actions, headerActions, onClose, initialFocus, width = 360 }: {
  title: string;
  /** 제목 오른쪽에 붙는 작은 버튼들 (닫기 ✕·뒤로 ‹ 등). 생략하면 제목만. */
  headerActions?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** 아래 버튼 줄. 주 버튼을 마지막에 둔다. */
  actions?: ReactNode;
  onClose(): void;
  /** 처음 포커스할 요소의 선택자 (다이얼로그 안에서 찾는다). */
  initialFocus?: string;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  useModal(true);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const first = (initialFocus && el?.querySelector<HTMLElement>(initialFocus)) || el?.querySelector<HTMLElement>(FOCUSABLE) || el;
    first?.focus();
    return () => { if (prev && document.contains(prev)) prev.focus(); };
    // 여는 순간 한 번만 — 다시 그릴 때마다 포커스를 빼앗으면 입력이 안 된다.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); onClose(); return; }
    if (e.key !== "Tab" || !ref.current) return;
    const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const i = nextFocusIndex(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
    if (i < 0) return;
    e.preventDefault();
    items[i].focus();
  };

  return (
    <div className="dialog-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined} tabIndex={-1} style={{ width }} onKeyDown={onKeyDown}>
        {headerActions ? (
          <div className="dialog-head">
            <h3 id={titleId} className="dialog-title">{title}</h3>
            <span className="dialog-head-actions">{headerActions}</span>
          </div>
        ) : <h3 id={titleId} className="dialog-title">{title}</h3>}
        {description && <div id={descId} className="dialog-desc">{description}</div>}
        {children}
        {actions && <div className="dialog-actions">{actions}</div>}
      </div>
    </div>
  );
}

/**
 * 고르기 칸 하나 — 라디오처럼 동작하는 카드 (메모 삭제의 보관/내보내기/그냥 삭제 등).
 * 화살표로 옮기는 라디오 그룹 대신 버튼 여러 개로 둔다: Tab 하나로 모두 닿고, 설명 줄이 길어도 읽힌다.
 */
export function DialogOption({ selected, title, detail, onSelect, children }: {
  selected: boolean; title: string; detail?: ReactNode; onSelect(): void; children?: ReactNode;
}) {
  return (
    <div className={`dialog-option${selected ? " on" : ""}`}>
      <button type="button" className="dialog-option-head" aria-pressed={selected} onClick={onSelect}>
        <span className="dialog-option-mark" aria-hidden>{selected ? "◉" : "○"}</span>
        <span>
          <span className="dialog-option-title">{title}</span>
          {detail && <span className="dialog-option-detail">{detail}</span>}
        </span>
      </button>
      {selected && children && <div className="dialog-option-body">{children}</div>}
    </div>
  );
}
