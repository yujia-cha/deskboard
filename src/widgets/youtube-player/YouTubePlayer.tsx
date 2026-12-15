import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useOpenModals } from "../../core/modal";
import { useSettings } from "../../core/settings";
import type { WidgetProps } from "../types";
import { overlaps, startPage } from "./url";
import { playerPhase, startsRunning } from "./phase";
import { clampVolume, VOLUME_STEP, volumeIcon, wheelVolume } from "./volume";
import "./YouTubePlayer.css";

export interface YouTubePlayerSettings extends Record<string, unknown> {
  /** 시작 페이지 링크(비우면 홈). 0.5.0 의 "재생할 링크" 를 그대로 받는다. */
  url: string;
  /** 소리 크기 0~100 — 위젯 도구 줄에서 바꾼다. 다음 영상·다시 켰을 때도 이 값으로 건다. */
  volume: number;
  muted: boolean;
  /** 앱을 켤 때 바로 시작할지(기본 끔). 끄면 ▶ 시작을 눌러야 웹뷰를 만든다 — 메모리 절약. */
  autoStart: boolean;
}


type NavAction = "back" | "forward" | "reload" | "home" | "external";

/**
 * YouTube 플레이어 — 위젯 안의 작은 브라우저. youtube.com 을 그대로 연다(검색·추천·재생목록·로그인).
 *
 * 화면은 HTML 이 아니라 **네이티브 자식 웹뷰**(`src-tauri/src/player.rs`)다. 이 컴포넌트는 그 웹뷰를
 * 놓을 자리(`.ytp-view`)를 비워 두고 위치를 알려 줄 뿐이다. 네이티브 창은 HTML 위에 그려져
 * 겹치는 팝업·다이얼로그를 가리므로, 그런 동안에는 숨기고 자리표시를 보인다.
 *
 * 웹뷰는 **▶ 시작을 눌러야 만든다**(설정 `autoStart` 가 켜져 있으면 바로). youtube.com 한 페이지가
 * 렌더러 프로세스 하나와 수백 MB 를 쓰므로, 상시 떠 있는 대시보드가 보지도 않는 동안 쥐고 있지 않게 한다.
 * ⏻ 끄기는 숨기기와 달리 웹뷰를 닫는다(재생도 멈춘다). 켜짐 상태는 저장하지 않는다.
 */
export function YouTubePlayer({ instanceId, settings, editing }: WidgetProps<YouTubePlayerSettings>) {
  const view = useRef<HTMLDivElement>(null);
  const settingsOpen = useSettings((s) => s.settingsOpen);
  const overlayRects = useSettings((s) => s.overlayRects);
  const box = useSettings((s) => s.instances.find((i) => i.id === instanceId));
  const modals = useOpenModals();
  const updateWidgetSettings = useSettings((s) => s.updateWidgetSettings);
  const [error, setError] = useState<string | null>(null);
  // 마운트할 때 한 번만 읽는다 — 설정에서 나중에 바꿔도 지금 켜진/꺼진 상태를 건드리지 않는다.
  const [running, setRunning] = useState(() => startsRunning(settings.autoStart));

  const start = startPage(settings.url ?? "");
  const level = clampVolume(settings.volume);
  const muted = settings.muted === true;
  const covered = !!box && Object.values(overlayRects).some((r) => overlaps(r, box));
  const phase = playerPhase(running, editing || settingsOpen || modals > 0 || covered);
  const hidden = phase !== "on";
  const reason = editing ? "편집 중에는 화면을 잠시 숨겨요"
    : settingsOpen ? "설정 창을 닫으면 다시 보여요"
    : "열린 창을 닫으면 다시 보여요";

  // 이 위젯의 명령은 보낸 순서대로 — 만들기(느림)가 숨기기보다 늦게 닿으면 편집 중에 화면이 튀어나온다.
  // `core/ipc::invokeInOrder` 와 같지만 오류를 삼키지 않고 위젯에 보인다.
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const send = (cmd: string, args: Record<string, unknown>, onError?: () => void) => {
    const p = chain.current.then(() => invoke(cmd, { id: instanceId, ...args }));
    chain.current = p.catch(() => {});
    p.catch((e) => { setError(String(e)); onError?.(); });
  };

  const bounds = () => {
    const r = view.current?.getBoundingClientRect();
    return r && r.width >= 1 && r.height >= 1 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
  };

  // 시작 주소가 바뀌면(설정에서 링크를 바꿈) 새로 연다. 첫 렌더는 건너뛴다.
  const firstStart = useRef(start);
  useEffect(() => {
    if (firstStart.current === start) return;
    firstStart.current = start;
    if (running) send("player_close", {});
  }, [start, instanceId]);

  // 보이기·숨기기·자리. 웹뷰 만들기는 백엔드에서 시간이 걸리므로 순서를 지켜 보낸다(`invokeInOrder`).
  // 꺼져 있으면 아무것도 보내지 않는다 — 웹뷰를 만들지 않는 것이 이 상태의 목적이다(닫기는 `stop` 이 보낸다).
  useLayoutEffect(() => {
    if (phase === "off") return;
    if (phase === "hidden") { send("player_hide", {}); return; }
    const b = bounds();
    if (!b) return;
    setError(null);
    // 만들지 못하면 꺼진 상태로 돌아가 ▶ 시작으로 다시 시도할 수 있게 한다.
    send("player_show", { url: start, bounds: b, volume: { level, muted } }, () => setRunning(false));
    // 소리는 아래 effect 가 따로 보낸다 — 바꿀 때마다 자리를 다시 보낼 이유는 없다.
  }, [phase, start, instanceId, box?.x, box?.y, box?.w, box?.h]);

  // 소리 크기. 첫 값은 player_show 가 실어 가므로 바뀔 때만 보낸다.
  const sentVolume = useRef({ level, muted });
  useEffect(() => {
    if (sentVolume.current.level === level && sentVolume.current.muted === muted) return;
    sentVolume.current = { level, muted };
    send("player_volume", { volume: { level, muted } });
  }, [level, muted, instanceId]);

  const setVolume = (next: number) => {
    const v = clampVolume(next);
    // 막대를 움직이면 음소거는 풀린다(0 으로 내리면 그 자체로 소리가 없다).
    updateWidgetSettings(instanceId, { volume: v, muted: false });
  };
  const toggleMute = () => {
    // 0 에서는 음소거를 풀어도 들리지 않으므로 절반으로 되살린다.
    if (level === 0) updateWidgetSettings(instanceId, { volume: 50, muted: false });
    else updateWidgetSettings(instanceId, { muted: !muted });
  };

  // 크기 조절·배율·창 크기 변화 — 자리만 다시 알린다.
  useEffect(() => {
    const el = view.current;
    if (!el || hidden) return;
    const push = () => { const b = bounds(); if (b) send("player_bounds", { bounds: b }); };
    const ro = new ResizeObserver(push);
    ro.observe(el);
    window.addEventListener("resize", push);
    return () => { ro.disconnect(); window.removeEventListener("resize", push); };
  }, [hidden, instanceId]);

  // 위젯이 사라지면 웹뷰도 닫는다(재생도 멈춘다).
  useEffect(() => () => { send("player_close", {}); }, [instanceId]);

  const nav = (action: NavAction) => {
    setError(null);
    send("player_nav", { action });
  };
  const begin = () => { setError(null); setRunning(true); };
  const stop = () => {
    setError(null);
    setRunning(false);
    send("player_close", {});
  };

  return (
    <div className="ytp">
      <div className="ytp-bar" role="toolbar" aria-label="YouTube 플레이어 탐색">
        <button onClick={() => nav("back")} disabled={!running} title="뒤로" aria-label="뒤로">←</button>
        <button onClick={() => nav("forward")} disabled={!running} title="앞으로" aria-label="앞으로">→</button>
        <button onClick={() => nav("reload")} disabled={!running} title="새로고침" aria-label="새로고침">↻</button>
        <button onClick={() => nav("home")} disabled={!running} title="YouTube 홈" aria-label="YouTube 홈">⌂</button>
        <span className="ytp-volume" onWheel={(e) => setVolume(wheelVolume(level, e.deltaY))}>
          <button onClick={toggleMute} title={muted ? "음소거 해제" : "음소거"} aria-label={muted ? "음소거 해제" : "음소거"} aria-pressed={muted}>
            {volumeIcon(level, muted)}
          </button>
          <input
            type="range" min={0} max={100} step={VOLUME_STEP} value={muted ? 0 : level}
            onChange={(e) => setVolume(Number(e.currentTarget.value))}
            aria-label="소리 크기" aria-valuetext={muted ? "음소거" : `${level}`}
          />
          <span className="ytp-volume-num ytp-roomy dim" aria-hidden>{muted ? 0 : level}</span>
        </span>
        <span className="ytp-brand dim"><span className="ytp-logo" aria-hidden>▶</span>{/* 켜지면 ⏻ 가 자리를 차지하고 페이지가 이미 YouTube 라 글자는 뺀다 */}{!running && <span className="ytp-roomy">YouTube</span>}</span>
        {running && (
          <button onClick={stop} title="끄기 — 플레이어를 닫아 메모리를 돌려줘요" aria-label="플레이어 끄기">⏻</button>
        )}
        <button onClick={() => nav("external")} disabled={!running} title="기본 브라우저에서 열기" aria-label="기본 브라우저에서 열기">↗</button>
      </div>
      <div className="ytp-view" ref={view}>
        {phase === "off" && (
          <div className="ytp-placeholder ytp-off">
            <button className="ytp-start" onClick={begin} aria-label="YouTube 플레이어 시작">
              <span className="ytp-start-icon" aria-hidden>▶</span>
              <span>시작</span>
            </button>
            <span className="dim">눌러야 YouTube 를 불러와요<br />꺼 두는 동안은 메모리를 쓰지 않아요</span>
          </div>
        )}
        {phase === "hidden" && (
          <div className="ytp-placeholder dim">
            <span className="ytp-logo" aria-hidden>▶</span>
            <span>{reason}</span>
          </div>
        )}
      </div>
      {error && <div className="ytp-error" role="alert">{error}</div>}
    </div>
  );
}
