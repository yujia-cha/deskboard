import { Component, type ErrorInfo, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./ErrorBoundary.css";

/**
 * 위젯 하나의 렌더 오류를 그 위젯 안에 가둔다.
 *
 * 없으면 한 위젯의 예외가 React 트리 전체를 내려 **대시보드가 통째로 사라진다** —
 * 창이 투명이라 사용자에게는 "앱이 죽었다" 로 보이고, 트레이 말고는 단서가 없다.
 * 카드(WidgetFrame)는 바깥에 남으므로 편집 모드의 이동·제거·설정은 그대로 된다.
 *
 * `resetKeys` 중 하나가 바뀌면(설정 변경 등) 저절로 다시 그려 본다.
 * 렌더 중 오류만 잡는다 — 이벤트 핸들러·비동기 오류는 위젯이 직접 처리한다.
 */
export class WidgetErrorBoundary extends Component<
  { title: string; resetKeys: unknown[]; onOpenSettings(): void; children: ReactNode },
  { error: Error | null; keys: unknown[] }
> {
  state = { error: null as Error | null, keys: this.props.resetKeys };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(
    props: { resetKeys: unknown[] },
    state: { error: Error | null; keys: unknown[] },
  ) {
    if (state.error && changed(state.keys, props.resetKeys)) return { error: null, keys: props.resetKeys };
    return { keys: props.resetKeys };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[widget:${this.props.title}]`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="widget-error" role="alert">
        <strong>⚠ {this.props.title} 위젯에 문제가 생겼어요</strong>
        <span className="widget-error-detail">다른 위젯은 그대로 동작해요.</span>
        <span className="widget-error-actions">
          <button onClick={() => this.setState({ error: null })}>다시 시도</button>
          <button onClick={this.props.onOpenSettings}>설정</button>
        </span>
      </div>
    );
  }
}

export const changed = (a: unknown[], b: unknown[]) => a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));

/**
 * 마지막 그물 — 위젯 밖(캔버스·설정 패널)에서 난 오류. 대시보드가 통째로 사라지는 대신
 * 왼쪽 위에 작은 카드를 남긴다. 그 카드를 누를 수 있게 히트 영역을 직접 등록한다
 * (평소 등록하던 `App` 은 이미 내려갔다).
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[app]", error, info.componentStack);
    invoke("set_hit_regions", { rects: [{ x: 16, y: 16, w: 320, h: 120 }], enabled: true }).catch(() => {});
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="widget-error app-error" role="alert">
        <strong>⚠ 대시보드에 문제가 생겼어요</strong>
        <span className="widget-error-detail">{String(this.state.error.message || this.state.error)}</span>
        <span className="widget-error-actions"><button onClick={() => location.reload()}>다시 불러오기</button></span>
      </div>
    );
  }
}
