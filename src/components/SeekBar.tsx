import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import {
  displayPosition, formatTime, keepPending, PENDING_TIMEOUT_MS, positionFromKey, positionFromPointer,
  type Pending, type Timeline,
} from "../core/seek";
import "./SeekBar.css";

/** 화면 갱신 간격. 사이는 CSS `transition` 이 선형으로 잇는다 — 매 프레임(rAF) 다시 그리는 것만큼
 *  매끄럽지만 상시 떠 있는 위젯이 초당 60번 그리지 않는다. */
const FRAME_MS = 250;
/** 예상 위치에서 이만큼 벗어나면 "점프" — 그 프레임은 애니메이션 없이 바로 옮긴다. */
const JUMP_MS = 600;

interface Props {
  /** null 이면 막대를 그리지 않는다. 길이가 0 이하(라이브 등)여도 그리지 않는다. */
  timeline: Timeline | null;
  /** 시크. 실패하면 throw — 막대는 서버 값으로 돌아가고 `onError` 가 불린다. 없으면 보기 전용. */
  onSeek?: (ms: number) => Promise<void>;
  onError?: (message: string) => void;
  /** 재생 중 끝에 닿았을 때 한 번 (다음 곡을 바로 물어보는 데 쓴다) */
  onEnd?: () => void;
  /** 막대 색. 기본은 `--accent`. */
  color?: string;
  label?: string;
}

/**
 * 재생 시간 바 — 보간·낙관적 시크·드래그·키보드(←→ 5초, Home/End). 계산은 `core/seek.ts`.
 *
 * 위젯들이 각자 1초 `setInterval` 과 `transition: width 1s` 로 그리던 것을 대신한다. 그 조합이
 * 재생을 시작해도 막대가 **최대 2초** 늦게 움직이던 원인 중 하나였다(0.5.1).
 */
export function SeekBar({ timeline, onSeek, onError, onEnd, color, label = "재생 위치" }: Props) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState<{ ms: number; x: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const bar = useRef<HTMLDivElement>(null);
  const last = useRef<{ pos: number; at: number } | null>(null);
  const ended = useRef(false);

  const tl = timeline;
  const duration = tl?.durationMs ?? 0;
  const playing = !!tl?.playing;

  // 서버 값이 오면 보류 중인 시크를 놓을지 본다.
  useEffect(() => {
    if (!tl || !pending) return;
    if (!keepPending(tl, pending, Date.now())) setPending(null);
  }, [tl?.positionMs, tl?.at, tl?.playing, tl?.durationMs, pending]);

  // 곡이 바뀌면(길이가 다름) 지난 곡의 시크는 뜻이 없다 — 새 곡이 엉뚱한 자리에서 시작해 보이지 않게.
  useEffect(() => { setPending(null); setDrag(null); }, [duration]);

  // 앱이 시크를 조용히 무시하면 서버 값이 영영 목표에 오지 않는다 — 시간이 다 되면 놓는다.
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => setPending(null), PENDING_TIMEOUT_MS + 50);
    return () => clearTimeout(t);
  }, [pending]);

  // 재생 중에만 시계를 돌린다.
  useEffect(() => {
    setNow(Date.now());
    if (!playing) return;
    const t = setInterval(() => setNow(Date.now()), FRAME_MS);
    return () => clearInterval(t);
  }, [playing, tl?.at, tl?.positionMs]);

  // 곡이 바뀌거나 처음으로 돌아가면 다시 "끝" 을 알릴 수 있다.
  const pos = tl ? (drag ?? displayPosition(tl, pending, now)) : 0;
  useEffect(() => {
    if (!playing || duration <= 0) return;
    if (pos >= duration) {
      if (!ended.current) { ended.current = true; onEnd?.(); }
    } else if (pos < duration - 1000) {
      ended.current = false;
    }
  }, [pos, duration, playing, onEnd]);

  if (!tl || duration <= 0) return null;

  // 예상대로 흘러온 위치면 이어서 애니메이션, 아니면(시크·새 곡·드래그) 바로 옮긴다.
  const prev = last.current;
  const expected = prev ? prev.pos + (playing ? now - prev.at : 0) : pos;
  const smooth = drag === null && playing && !!prev && Math.abs(pos - expected) < JUMP_MS;
  last.current = { pos, at: now };

  const frac = Math.min(1, Math.max(0, pos / duration));
  const seekable = !!onSeek;

  const commit = async (ms: number) => {
    if (!onSeek) return;
    const p = { targetMs: ms, at: Date.now() };
    setPending(p);
    try {
      await onSeek(ms);
    } catch (e) {
      setPending((cur) => (cur === p ? null : cur));
      onError?.(String(e));
    }
  };

  const fromEvent = (e: PointerEvent) => {
    const r = bar.current?.getBoundingClientRect();
    return r ? positionFromPointer(e.clientX, r.left, r.width, duration) : 0;
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!seekable || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag(fromEvent(e));
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const ms = fromEvent(e);
    const r = bar.current?.getBoundingClientRect();
    if (seekable && r) setHover({ ms, x: Math.min(r.width, Math.max(0, e.clientX - r.left)) });
    if (drag !== null) setDrag(ms);
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (drag === null) return;
    const ms = fromEvent(e);
    setDrag(null);
    void commit(ms);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!seekable) return;
    const ms = positionFromKey(e.key, pos, duration);
    if (ms === null) return;
    e.preventDefault();
    void commit(ms);
  };

  const style = { "--seek-color": color ?? "var(--accent)", "--seek-frac": frac } as CSSProperties;
  return (
    <div className={`seek${seekable ? " seekable" : ""}${drag !== null ? " dragging" : ""}`} style={style}>
      <div
        ref={bar}
        className="seek-hit"
        role="slider"
        tabIndex={seekable ? 0 : -1}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={Math.round(pos)}
        aria-valuetext={`${formatTime(pos)} / ${formatTime(duration)}`}
        aria-disabled={!seekable}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKeyDown}
      >
        <div className="seek-track">
          <span className={`seek-fill${smooth ? " smooth" : ""}`} />
        </div>
        {seekable && <span className={`seek-knob${smooth ? " smooth" : ""}`} aria-hidden />}
        {hover && drag === null && (
          <span className="seek-tip" style={{ left: hover.x }} aria-hidden>{formatTime(hover.ms)}</span>
        )}
      </div>
      <div className="seek-times dim">
        <span>{formatTime(pos)}</span>
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  );
}
