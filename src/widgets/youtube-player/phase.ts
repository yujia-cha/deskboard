/**
 * 플레이어 화면이 지금 어떤 상태인지 — 순수 함수(테스트 있음).
 *
 * - `off`    : 웹뷰가 없다. 시작 버튼만 그린다(앱을 켠 직후의 기본값 — 메모리 절약).
 * - `hidden` : 웹뷰는 있지만 편집 모드·설정 창·겹치는 팝업 때문에 잠시 숨긴다(재생은 계속).
 * - `on`     : 웹뷰를 그 자리에 보인다.
 *
 * 꺼져 있으면 가려졌는지는 상관없다 — 숨길 웹뷰가 없다.
 */
export type PlayerPhase = "off" | "hidden" | "on";

export function playerPhase(running: boolean, covered: boolean): PlayerPhase {
  if (!running) return "off";
  return covered ? "hidden" : "on";
}

/**
 * 위젯이 처음 그려질 때 바로 켤지. 켜짐 상태는 저장하지 않으므로 앱을 켤 때마다 이 값으로 시작한다.
 * 설정값이 정확히 `true` 일 때만 켠다 — 키가 없는 옛 저장값(0.5.1)은 꺼진 채로 시작한다.
 */
export function startsRunning(autoStart: unknown): boolean {
  return autoStart === true;
}
