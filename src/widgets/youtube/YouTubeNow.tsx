import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { invokeInOrder, useProviderData } from "../../core/ipc";
import type { WidgetProps } from "../types";
import { classify, formatTime, pickSession, progressAt, type MediaSession, type SourceFilter } from "./session";
import "./YouTubeNow.css";

export interface YouTubeNowSettings extends Record<string, unknown> {
  source: SourceFilter;
  showArt: boolean;
}

/** 진행 시간 — **이 컴포넌트만** 1초마다 다시 그린다 (썸네일까지 매초 그릴 이유가 없다). */
function Progress({ session }: { session: MediaSession }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!session.playing) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [session.playing, session.updated_at_ms, session.position_ms]);

  const pos = progressAt(session, now);
  const pct = session.duration_ms > 0 ? (pos / session.duration_ms) * 100 : 0;
  // 라이브 방송 등 길이가 없으면 막대를 숨긴다 — 0% 에 멈춘 막대는 고장처럼 보인다.
  if (session.duration_ms <= 0) return null;
  return (
    <div className="yt-progress">
      <div className="yt-bar" role="progressbar" aria-label="재생 위치"
        aria-valuemin={0} aria-valuemax={session.duration_ms} aria-valuenow={pos}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="yt-times dim"><span>{formatTime(pos)}</span><span>{formatTime(session.duration_ms)}</span></div>
    </div>
  );
}

/**
 * 지금 재생 중 — 브라우저·앱에서 재생 중인 YouTube / YouTube Music.
 * 데이터는 Windows 미디어 세션(`providers/media`)에서 온다. 로그인·키가 필요 없다.
 */
export function YouTubeNow({ settings, size }: WidgetProps<YouTubeNowSettings>) {
  const sessions = useProviderData<MediaSession[]>("media://update", "media_now");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invokeInOrder("media_set_active", { active: true });
    return () => { invokeInOrder("media_set_active", { active: false }); };
  }, []);

  const session = sessions ? pickSession(sessions, settings.source) : null;
  // 곡이 바뀌면 지난 오류는 더 이상 뜻이 없다
  useEffect(() => { setError(null); }, [session?.app_id, session?.title]);

  if (!sessions) return <div className="dim">불러오는 중…</div>;
  if (!session) {
    return (
      <div className="yt-empty dim">
        <span className="yt-logo" aria-hidden>▶</span>
        <span>YouTube나 YouTube Music을 재생하면 여기에 나와요</span>
      </div>
    );
  }

  const control = async (action: "toggle" | "next" | "previous") => {
    setError(null);
    try { await invoke("media_control", { appId: session.app_id, action }); } catch (e) { setError(String(e)); }
  };
  const source = classify(session.app_id);
  const artSize = Math.max(48, Math.min(110, size.h * 0.55));
  const subtitle = [session.artist, session.album].filter(Boolean).join(" · ");

  return (
    <div className="yt">
      <div className="yt-source dim" title={session.app_id}>
        <span className="yt-logo" aria-hidden>▶</span>{source.label}
      </div>
      <div className="yt-now">
        {settings.showArt && (
          <div className="yt-art" style={{ width: artSize, height: artSize }}>
            {session.thumb ? <img src={session.thumb} alt="" /> : <span aria-hidden>♪</span>}
          </div>
        )}
        <div className="yt-info">
          <div className="yt-title" title={session.title}>{session.title}</div>
          {subtitle && <div className="yt-artist dim" title={subtitle}>{subtitle}</div>}
          <Progress session={session} />
          <div className="yt-controls">
            <button onClick={() => control("previous")} title="이전" aria-label="이전">⏮</button>
            <button className="yt-play" onClick={() => control("toggle")}
              title={session.playing ? "일시정지" : "재생"} aria-label={session.playing ? "일시정지" : "재생"}>
              {session.playing ? "⏸" : "▶"}
            </button>
            <button onClick={() => control("next")} title="다음" aria-label="다음">⏭</button>
          </div>
        </div>
      </div>
      {error && <div className="yt-error" role="alert">{error}</div>}
    </div>
  );
}
