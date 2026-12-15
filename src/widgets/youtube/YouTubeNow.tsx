import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { invokeInOrder, useProviderData } from "../../core/ipc";
import { SeekBar } from "../../components/SeekBar";
import type { WidgetProps } from "../types";
import { classify, pickSession, toTimeline, type MediaSession, type SourceFilter } from "./session";
import "./YouTubeNow.css";

export interface YouTubeNowSettings extends Record<string, unknown> {
  source: SourceFilter;
  showArt: boolean;
}

/**
 * YouTube Music — 지금 재생 중인 곡의 리모컨(제목·썸네일·시간 바·재생 제어).
 * 데이터는 Windows 미디어 세션(`providers/media`)에서 온다. 로그인·키가 필요 없다.
 * 영상을 **보는** 것은 YouTube 플레이어 위젯의 몫이고, 그 위젯이 트는 것은 여기서 빠진다(`session.ts::SELF`).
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
        <span>YouTube Music을 재생하면 여기에 나와요</span>
      </div>
    );
  }

  const appId = session.app_id;
  const control = async (action: "toggle" | "next" | "previous") => {
    setError(null);
    try { await invoke("media_control", { appId, action }); } catch (e) { setError(String(e)); }
  };
  const seek = async (positionMs: number) => {
    setError(null);
    await invoke("media_seek", { appId, positionMs: Math.round(positionMs) });
  };
  const source = classify(appId);
  const artSize = Math.max(48, Math.min(160, size.w * 0.4, size.h - 26));
  const subtitle = [session.artist, session.album].filter(Boolean).join(" · ");

  return (
    <div className="yt">
      <div className="yt-source dim" title={appId}>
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
          <SeekBar timeline={toTimeline(session)} onSeek={seek} onError={setError} color="var(--brand-youtube)" />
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
