/**
 * 탭 목록에서 키 하나로 옮겨 갈 탭 (WAI-ARIA Tabs 패턴).
 *
 * ←/→ 는 양 끝에서 반대쪽으로 돈다 — 탭이 넷뿐이라 끝에서 멈추면 되레 "고장" 처럼 느껴진다.
 * Home/End 는 처음/끝. 그 밖의 키나 탭이 없으면 -1 (아무것도 하지 않음).
 */
export function nextTabIndex(count: number, current: number, key: string): number {
  if (count <= 0) return -1;
  const cur = current >= 0 && current < count ? current : 0;
  switch (key) {
    case "ArrowRight": return (cur + 1) % count;
    case "ArrowLeft": return (cur - 1 + count) % count;
    case "Home": return 0;
    case "End": return count - 1;
    default: return -1;
  }
}
