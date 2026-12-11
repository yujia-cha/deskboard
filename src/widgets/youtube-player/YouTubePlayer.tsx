import { useEffect, useRef, useState, type FormEvent } from "react";
import { useModal } from "../../core/modal";
import { useSettings } from "../../core/settings";
import type { WidgetProps } from "../types";
import { embedUrl, parseYouTube } from "./url";
import "./YouTubePlayer.css";

export interface YouTubePlayerSettings extends Record<string, unknown> {
  url: string;
}

/**
 * 위젯 안 YouTube 플레이어 — 붙여넣은 동영상·재생목록(YouTube Music 링크 포함)을 임베드로 튼다.
 *
 * 로그인하지 않은 플레이어다: 프리미엄(광고 없음)이 적용되지 않고, 퍼가기를 막아 둔 영상
 * (공식 음원에 많다)은 플레이어 안에서 "재생할 수 없음" 이 뜬다. 그 판단은 YouTube 가 한다.
 */
export function YouTubePlayer({ instanceId, settings, editing }: WidgetProps<YouTubePlayerSettings>) {
  const ref = parseYouTube(settings.url ?? "");
  if (!ref) return <LinkForm instanceId={instanceId} initial={settings.url ?? ""} />;
  return <Player src={embedUrl(ref, window.location.origin)} editing={editing} />;
}

/**
 * 전체화면 동안은 모달처럼 센다 — 창은 잠금 상태에서 다른 앱 **아래**에 있고 클릭으로도
 * 올라오지 않으므로(`window.rs::hold_z_proc`), 세지 않으면 전체화면 영상이 앱 창 뒤에 숨는다.
 * 모달로 세면 히트 영역이 꺼지면서 창이 올라오고(`raise_for_modal`), 나오면 다시 내려간다.
 */
function Player({ src, editing }: { src: string; editing: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setFullscreen(!!frame.current && document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  useModal(fullscreen);
  return (
    <iframe
      ref={frame}
      className={`ytp-frame${editing ? " editing" : ""}`}
      src={src}
      title="YouTube 플레이어"
      // Referer 가 없으면 YouTube 가 오류 153 으로 거부한다 — 출처만 보낸다.
      referrerPolicy="strict-origin-when-cross-origin"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
    />
  );
}

function LinkForm({ instanceId, initial }: { instanceId: string; initial: string }) {
  const update = useSettings((s) => s.updateWidgetSettings);
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(initial ? "YouTube 링크로 읽을 수 없어요" : null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!parseYouTube(text)) { setError("YouTube·YouTube Music 동영상이나 재생목록 링크를 넣어 주세요"); return; }
    update(instanceId, { url: text.trim() });
  };
  return (
    <form className="ytp-form" onSubmit={submit}>
      <label className="ytp-label" htmlFor={`ytp-${instanceId}`}>재생할 링크</label>
      <div className="ytp-row">
        <input id={`ytp-${instanceId}`} value={text} placeholder="youtube.com/watch?v=… 또는 재생목록"
          aria-invalid={!!error} onChange={(e) => { setText(e.target.value); setError(null); }} />
        <button type="submit" disabled={!text.trim()}>열기</button>
      </div>
      {error
        ? <div className="ytp-error" role="alert">{error}</div>
        : <div className="dim ytp-hint">로그인 없이 재생돼 광고가 나올 수 있고, 퍼가기를 막은 영상은 재생되지 않아요.</div>}
    </form>
  );
}
