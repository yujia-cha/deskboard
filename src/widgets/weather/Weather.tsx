import { useCallback, useEffect, useState } from "react";
import { invokeInOrder, useEvent } from "../../core/ipc";
import type { WidgetProps } from "../types";
import { PlacePicker } from "./PlacePicker";
import { samePlace, validPlace } from "./match";
import "./Weather.css";

export interface WeatherSettings extends Record<string, unknown> {
  place: string;
  lat: number;
  lon: number;
  showHourly: boolean;
  showFeels: boolean;
}

interface Hour { hour: number; temp_c: number; pop: number; code: number }
interface Sample {
  temp_c: number; feels_c: number; pop: number; code: number; text: string; icon: string;
  is_day: boolean; high_c: number; low_c: number; hourly: Hour[]; error: string | null;
  /** 어느 위치의 날씨인가 — 위젯마다 도시가 다를 수 있다 */
  lat: number; lon: number;
}

const round = (n: number) => (Number.isFinite(n) ? Math.round(n) : null);
const deg = (n: number) => { const r = round(n); return r === null ? "—" : `${r}°`; };

export function Weather({ instanceId, settings, editing }: WidgetProps<WeatherSettings>) {
  const [w, setW] = useState<Sample | null>(null);
  const [picking, setPicking] = useState(false);
  const hasPlace = validPlace(settings.lat, settings.lon) !== null;

  // 위젯이 떠 있는 동안만 백엔드가 이 위치의 날씨를 받아온다. 위젯마다 한 번씩 켜고 끈다 —
  // 백엔드가 위치별로 세므로, 다른 도시를 보는 위젯이나 같은 도시의 다른 위젯에 영향이 없다.
  useEffect(() => {
    setW(null); // 도시를 바꿨으면 이전 도시의 날씨를 보여 주지 않는다
    const p = validPlace(settings.lat, settings.lon);
    if (!p) return;
    invokeInOrder("weather_set_active", { active: true, lat: p.lat, lon: p.lon });
    return () => { invokeInOrder("weather_set_active", { active: false, lat: p.lat, lon: p.lon }); };
  }, [settings.lat, settings.lon]);

  // 이벤트는 모든 위치가 한 이름으로 온다 — 내 좌표의 것만 받는다.
  useEvent<Sample>("weather://update", useCallback((s: Sample) => {
    const p = validPlace(settings.lat, settings.lon);
    if (p && samePlace(s, p)) setW(s);
  }, [settings.lat, settings.lon]));

  // 위치가 없거나, 편집 모드에서 바꾸려고 누른 동안에는 검색 UI 를 보여준다.
  if (!hasPlace || picking) {
    return (
      <div className="wx-setup">
        <div className="wx-setup-title">{hasPlace ? "위치 바꾸기" : "위치를 정해 주세요"}</div>
        <PlacePicker instanceId={instanceId} onDone={() => setPicking(false)} />
        {hasPlace && <button className="link" onClick={() => setPicking(false)}>취소</button>}
      </div>
    );
  }

  if (!w) return <div className="dim">날씨를 가져오는 중…</div>;
  if (w.error) return <div className="wx-error">{w.error}</div>;

  // 시간별 예보를 몇 칸 보일지, 아예 보일지는 숫자로 정하지 않는다 — CSS 가 실제 남은 자리로 정한다
  // 칸 수는 너비가 정하고(Weather.css, 안 들어가는 칸은 높이 0 줄로 감춰진다), 높이가 모자라면
  // 카드의 넘침 보정(WidgetFrame)이 내용 배율을 줄인다 — 예전엔 안쪽 높이 130 문턱 탓에 기본 크기에서 늘 숨었다.
  const showHourly = settings.showHourly && w.hourly.length > 0;

  return (
    <div className="wx">
      {editing && (
        <button className="wx-change link" onClick={() => setPicking(true)}>
          📍 {String(settings.place || "위치 바꾸기")}
        </button>
      )}
      <div className="wx-now">
        <span className="wx-icon" title={w.text}>{w.icon}</span>
        <span className="wx-temps">
          <span className="wx-temp">{deg(w.temp_c)}</span>
          <span className="wx-text">{w.text}</span>
          {settings.showFeels && <span className="wx-feels dim">체감 {deg(w.feels_c)}</span>}
        </span>
        <span className="wx-range dim">
          <span className="wx-hi">{deg(w.high_c)}</span>
          <span className="wx-lo">{deg(w.low_c)}</span>
          {w.pop > 0 && <span className="wx-pop">💧{w.pop}%</span>}
        </span>
      </div>

      {showHourly && (
        <div className="wx-hours">
          {w.hourly.map((h, i) => (
            <div className="wx-hour" key={`${h.hour}-${i}`}>
              <span className="wx-hour-time dim">{i === 0 ? "지금" : `${h.hour}시`}</span>
              <span className="wx-hour-temp">{deg(h.temp_c)}</span>
              <span className={`wx-hour-pop ${h.pop >= 40 ? "on" : "dim"}`}>
                {h.pop > 0 ? `${h.pop}%` : " "}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
