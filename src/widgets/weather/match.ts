/**
 * 날씨 이벤트가 이 위젯의 것인지 — 백엔드는 위치마다 받아 `weather://update` 하나로 보낸다.
 * 위젯은 자기 설정의 좌표와 같은 것만 받는다. 백엔드가 받은 숫자를 그대로 돌려주므로
 * 사실상 같은 값이지만, 부동소수 표기 차이에 흔들리지 않게 아주 작은 오차는 같다고 본다.
 */
export function samePlace(a: { lat: number; lon: number }, b: { lat: number; lon: number }): boolean {
  return Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;
}

/** 설정값이 쓸 수 있는 좌표인가. (0, 0) 은 "아직 안 정함" 이다 — 기본값이 0 이라서. */
export function validPlace(lat: unknown, lon: unknown): { lat: number; lon: number } | null {
  const [la, lo] = [Number(lat), Number(lon)];
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return null;
  if (la === 0 && lo === 0) return null;
  if (Math.abs(la) > 90 || Math.abs(lo) > 180) return null;
  return { lat: la, lon: lo };
}
