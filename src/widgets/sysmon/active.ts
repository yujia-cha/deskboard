import { useEffect } from "react";
import { invokeInOrder } from "../../core/ipc";

let refs = 0;

/**
 * 시스템 모니터 위젯이 떠 있는 동안만 백엔드가 재게 한다 (여러 위젯이 공유).
 *
 * 백엔드는 켜짐/꺼짐 하나만 안다 — 위젯마다 `false` 를 보내면 둘 중 하나를 닫았을 때
 * 나머지까지 멈춘다. 그래서 여기서 세고, 보낼 값은 **보내는 순간의** `refs` 로 정한다
 * (StrictMode 의 마운트→언마운트→마운트가 큐에 쌓여도 마지막이 현재 상태를 전한다).
 */
export function useSysmonActive() {
  useEffect(() => {
    refs += 1;
    invokeInOrder("sysmon_set_active", () => ({ active: refs > 0 }));
    return () => {
      refs -= 1;
      invokeInOrder("sysmon_set_active", () => ({ active: refs > 0 }));
    };
  }, []);
}
