import { useId, useLayoutEffect, useRef } from "react";
import { useSettings } from "../core/settings";
import "./Onboarding.css";

/**
 * 처음 설치한 사람에게 한 번 보여 주는 안내 카드 (`settings.onboarded`).
 *
 * 제목줄 없는 위젯만 있는 화면에서는 "어떻게 옮기지?", "빈 곳을 눌렀더니 바탕화면이 눌렸다" 가
 * 첫 5분의 질문이다. 그 넷만 적는다. 닫으면 다시 뜨지 않고, 설정 → 일반 → "시작 안내 다시 보기" 로 부른다.
 *
 * 위젯이 아니라 화면 위에 떠 있는 카드라 히트 영역을 따로 등록한다 — 안 그러면 잠금 상태에서
 * 버튼을 누른 클릭이 바탕화면으로 빠진다.
 */
export function Onboarding() {
  const onboarded = useSettings((s) => s.onboarded);
  const setOnboarded = useSettings((s) => s.setOnboarded);
  const setLocked = useSettings((s) => s.setLocked);
  const setOverlayRect = useSettings((s) => s.setOverlayRect);
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const el = ref.current;
    if (onboarded || !el) { setOverlayRect("onboarding", null); return; }
    const r = el.getBoundingClientRect();
    setOverlayRect("onboarding", { x: r.left, y: r.top, w: r.width, h: r.height });
    return () => setOverlayRect("onboarding", null);
  }, [onboarded, setOverlayRect]);

  if (onboarded) return null;
  return (
    <div ref={ref} className="onboarding" role="region" aria-labelledby={titleId}>
      <h3 id={titleId}><span aria-hidden>👋</span> deskboard 시작하기</h3>
      <ul>
        <li>오른쪽 위 <b>⚙</b> 을 누르면 <b>설정</b>이 열려요</li>
        <li>위젯을 옮기려면 <b>편집 모드</b>를 켜세요 (설정 → 일반)</li>
        <li>위젯 밖 빈 곳 클릭은 바탕화면으로 통과해요</li>
        <li>새 위젯은 설정 → <b>위젯</b> 탭에서 추가해요</li>
      </ul>
      <div className="onboarding-actions">
        <button onClick={() => setOnboarded(true)}>다시 보지 않기</button>
        <button className="primary" onClick={() => { setOnboarded(true); setLocked(false); }}>편집 모드로 시작</button>
      </div>
    </div>
  );
}
