import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { nextTabIndex } from "../core/tabs";
import "./Tabs.css";

export interface TabItem<T extends string> { id: T; label: ReactNode }

/**
 * 탭 목록 + 지금 탭의 내용 (WAI-ARIA Tabs, 자동 활성화).
 *
 * 선택된 탭만 Tab 순서에 든다(로빙 tabindex) — 탭 사이는 ←/→, 내용으로는 Tab 한 번.
 * 탭 넷을 Tab 으로 하나씩 지나야 하면 다이얼로그 안을 도는 데 너무 오래 걸린다.
 */
export function Tabs<T extends string>({ label, tabs, value, onChange, children }: {
  label: string;
  tabs: TabItem<T>[];
  value: T;
  onChange(id: T): void;
  /** 지금 탭의 내용 */
  children: ReactNode;
}) {
  const base = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const tabId = (id: T) => `${base}-tab-${id}`;
  const panelId = `${base}-panel`;

  const onKeyDown = (e: KeyboardEvent) => {
    const i = nextTabIndex(tabs.length, tabs.findIndex((t) => t.id === value), e.key);
    if (i < 0) return;
    e.preventDefault();
    onChange(tabs[i].id);
    listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[i]?.focus();
  };

  return (
    <>
      <div ref={listRef} className="tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {tabs.map((t) => {
          const on = t.id === value;
          return (
            <button key={t.id} type="button" role="tab" id={tabId(t.id)} aria-selected={on} aria-controls={panelId}
              tabIndex={on ? 0 : -1} className={`tab${on ? " on" : ""}`} onClick={() => onChange(t.id)}>
              {t.label}
            </button>
          );
        })}
      </div>
      <div className="tab-panel" role="tabpanel" id={panelId} aria-labelledby={tabId(value)}>
        {children}
      </div>
    </>
  );
}
