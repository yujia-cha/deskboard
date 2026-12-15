import { useEffect, useState } from "react";
import type { WidgetProps } from "../types";
import { DotDigits, layoutDigits, type GridStyle } from "./DotDigits";
import { WordClock } from "./WordClock";
import { BinaryClock, FibonacciClock } from "./OddClocks";
import { useBox } from "../../core/useBox";
import "./Clock.css";

export type DigitStyle = GridStyle | "system" | "word" | "binary" | "fibonacci";

export interface ClockSettings extends Record<string, unknown> {
  hour12: boolean; seconds: boolean; dateFormat: "long" | "short" | "mono" | "none"; timeZone: string;
  digitStyle: DigitStyle; dotChar: string; blockColor: string; glow: number; wordLang: "en" | "ko";
}

/** 격자 렌더러를 쓰는 스타일들 — 글리프만 다르고 파이프라인이 같다. */
const GRID_STYLES: GridStyle[] = ["blocks", "dots", "matrix", "neon"];
const isGrid = (s: DigitStyle): s is GridStyle => (GRID_STYLES as string[]).includes(s);

export function Clock({ settings, size }: WidgetProps<ClockSettings>) {
  const [now, setNow] = useState(() => new Date());
  const [faceRef, face] = useBox<HTMLDivElement>({ w: size.w, h: size.h * 0.7 });
  // 5분 단위로만 바뀌는 시계들은 자주 깨울 필요가 없다.
  const coarse = settings.digitStyle === "word" || settings.digitStyle === "fibonacci";
  useEffect(() => {
    const period = coarse ? 10_000 : settings.seconds ? 1000 : 10_000;
    const t = setInterval(() => setNow(new Date()), period);
    return () => clearInterval(t);
  }, [settings.seconds, coarse]);

  const tz = settings.timeZone?.trim() || undefined;
  const color = settings.blockColor?.trim() || undefined;

  // 타임존이 지정되면 그 지역의 벽시계 시각을 쓰는 Date 를 만든다
  // (워드/바이너리/피보나치는 시·분·초 숫자를 직접 읽기 때문에 필요하다).
  let local = now;
  if (tz) {
    try {
      local = new Date(now.toLocaleString("en-US", { timeZone: tz }));
      if (Number.isNaN(local.getTime())) local = now;
    } catch { local = now; }
  }

  let time: string, date = "";
  try {
    time = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit", minute: "2-digit", second: settings.seconds ? "2-digit" : undefined,
      hour12: settings.hour12, timeZone: tz,
    }).format(now);
    if (settings.dateFormat === "long")
      date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "full", timeZone: tz }).format(now);
    else if (settings.dateFormat === "short")
      date = new Intl.DateTimeFormat("sv-SE", { timeZone: tz }).format(now) +
        " (" + new Intl.DateTimeFormat("ko-KR", { weekday: "short", timeZone: tz }).format(now) + ")";
    else if (settings.dateFormat === "mono")
      date = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: tz }).format(now)
        + (settings.hour12 ? " " + new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: true, timeZone: tz }).format(now).replace(/[^AP]*([AP]M)/i, "$1") : "");
  } catch { time = "시간대 오류"; }

  // 숫자 칸 크기는 날짜 줄 높이를 숫자로 빼서 추정하지 않는다 — 날짜 줄이 제 높이를 쓰고 남은
  // 칸(.clock-face)을 실제로 잰다. 날짜 형식·글꼴이 바뀌어도 그대로 맞는다.
  const faceW = face.w, faceH = face.h;
  const dateEl = date && <div className={`clock-date ${settings.dateFormat === "mono" ? "mono" : ""}`}>{date}</div>;

  // --- 숫자가 아닌 시계들 ---
  if (settings.digitStyle === "word")
    return (
      <div className="clock">
        <div className="clock-face" ref={faceRef}>
          <WordClock date={local} lang={settings.wordLang === "ko" ? "ko" : "en"}
            size={{ w: faceW, h: faceH }} color={color} />
        </div>
        {dateEl}
      </div>
    );
  if (settings.digitStyle === "binary")
    return (
      <div className="clock">
        <div className="clock-face" ref={faceRef}>
          <BinaryClock date={local} size={{ w: faceW, h: faceH }} seconds={settings.seconds} color={color} />
        </div>
        {dateEl}
      </div>
    );
  if (settings.digitStyle === "fibonacci")
    return (
      <div className="clock">
        <div className="clock-face" ref={faceRef}>
          <FibonacciClock date={local} size={{ w: faceW, h: faceH }} color={color} />
        </div>
        {dateEl}
      </div>
    );

  // --- 격자 숫자 (블록·도트·매트릭스·네온) ---
  const m = time.match(/^(.*?)\s?(am|pm)$/i);
  const digits = (m ? m[1] : time).trim();

  if (isGrid(settings.digitStyle) && /^[\d: ]+$/.test(digits)) {
    const style = settings.digitStyle;
    const showAmPm = !!m && settings.dateFormat !== "mono";
    // 카드 모양에 맞춰 한 줄/두 줄 중 숫자가 더 크게 나오는 쪽을 고른다 — 정사각형·세로 카드에서
    // 한 줄이면 너비에 막혀 위아래가 텅 비었다. 크기는 지금 카드 크기로 매번 계산한다.
    const { lines, cell } = layoutDigits(digits, faceW - (showAmPm ? 28 : 0), faceH, style);
    const dot = settings.dotChar?.trim() || "■";
    return (
      <div className={`clock clock-${style}`}>
        <div className="clock-face" ref={faceRef}>
        <div className="clock-dots">
          {lines.length === 1
            ? <DotDigits text={lines[0]} cell={cell} style={style} dot={dot} color={color} glow={(settings.glow ?? 60) / 100} />
            : (
              <div className="clock-lines" style={{ gap: cell * 2 }}>
                {lines.map((l, i) => <DotDigits key={i} text={l} cell={cell} style={style} dot={dot} color={color} glow={(settings.glow ?? 60) / 100} />)}
              </div>
            )}
          {showAmPm && <span className="clock-ampm">{m![2].toUpperCase()}</span>}
        </div>
        </div>
        {dateEl}
      </div>
    );
  }

  const fontSize = Math.min(faceH * 0.9, faceW / (settings.seconds ? 4.6 : 3.2) / (settings.hour12 ? 1.25 : 1));
  return (
    <div className="clock">
      <div className="clock-face" ref={faceRef}>
        <div className="clock-time" style={{ fontSize }}>{time}</div>
      </div>
      {dateEl}
    </div>
  );
}

