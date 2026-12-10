import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSettings } from "./core/settings";
import { invokeInOrder, useEvent } from "./core/ipc";
import { useWallpaper } from "./core/wallpaper";
import { useOpenPopups } from "./core/dismiss";
import { useOpenModals } from "./core/modal";
import { keyboardWanted } from "./core/focus";
import { startUpdater } from "./core/updater";
import { Canvas } from "./components/Canvas";
import { SettingsPanel } from "./components/SettingsPanel";
import { UpdateDot } from "./components/UpdateDot";
import { Toasts } from "./components/Toasts";
import { Onboarding } from "./components/Onboarding";
import { WidgetFlowHost } from "./components/WidgetFlowHost";
import "./core/theme.css";
import "./App.css";

export default function App() {
  const load = useSettings((s) => s.load);
  const loaded = useSettings((s) => s.loaded);
  const locked = useSettings((s) => s.locked);
  const settingsOpen = useSettings((s) => s.settingsOpen);
  const instances = useSettings((s) => s.instances);
  const overlayRects = useSettings((s) => s.overlayRects);
  const blurStrength = useSettings((s) => s.blurStrength);
  const canvasMonitor = useSettings((s) => s.canvasMonitor);
  const setLocked = useSettings((s) => s.setLocked);
  const selection = useSettings((s) => s.selection);
  const clearSelection = useSettings((s) => s.clearSelection);
  const toggleTheme = useSettings((s) => s.toggleTheme);
  const openSettings = useSettings((s) => s.openSettings);

  // 대시보드가 키보드를 쓰는 중인지 백엔드에 알린다 (`core/focus.ts::keyboardWanted`).
  //
  // 시계·게이지처럼 칠 것이 없는 위젯을 눌렀을 때까지 대시보드가 키보드 포커스를 쥐고 있으면
  // Windows 의 IME 가 "사용 안 함" 으로 넘어가 한/영 키가 갈 곳을 잃는다. 백엔드가 그때만
  // 원래 창에 포커스를 돌려줄 수 있게, 여기서 진짜 입력 여부를 알려 준다.
  const [textFocus, setTextFocus] = useState(false);
  useEffect(() => {
    const editable = (el: Element | null) =>
      !!el && (el.matches("input, textarea, select") || (el as HTMLElement).isContentEditable);
    // focusout 은 새 포커스가 정해지기 **전에** 오므로 한 틱 뒤에 읽는다.
    const report = () => setTimeout(() => setTextFocus(editable(document.activeElement)), 0);
    document.addEventListener("focusin", report);
    document.addEventListener("focusout", report);
    return () => {
      document.removeEventListener("focusin", report);
      document.removeEventListener("focusout", report);
    };
  }, []);
  const openPopups = useOpenPopups();
  // 다이얼로그(`components/Dialog`)도 팝업처럼 Esc·Tab 을 받아야 한다.
  const openModals = useOpenModals();
  const wantsKeyboard = keyboardWanted({ textFocus, locked, settingsOpen, openPopups: openPopups + openModals });
  // 바뀔 때만 보낸다. 백엔드는 참 → 거짓 전이에서 반환을 예약하므로 순서가 중요하다.
  useEffect(() => {
    invokeInOrder("ui_set_keyboard_wanted", { active: wantsKeyboard });
  }, [wantsKeyboard]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (loaded) startUpdater(); }, [loaded]);

  // 카드 뒤에 깔 블러된 배경화면 (진짜 반투명)
  useWallpaper(loaded ? blurStrength : 0, canvasMonitor);

  // 트레이 메뉴 → 프론트 상태
  useEvent("ui://toggle_lock", useCallback(() => setLocked(!useSettings.getState().locked), [setLocked]));
  useEvent("ui://toggle_theme", toggleTheme);
  useEvent("ui://settings", useCallback(() => openSettings(null), [openSettings]));

  // Esc 는 한 단계씩 되돌린다 — 선택을 푸는 것과 편집을 끝내는 것은 다른 일이다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (useSettings.getState().selection.length) clearSelection();
      else setLocked(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setLocked, clearSelection]);

  // 창이 다른 크기의 작업영역으로 옮겨가면(모니터 변경·해상도 변경·작업표시줄 이동)
  // 화면 밖에 남는 위젯이 생긴다. 잡을 수 없는 위젯이 되기 전에 안으로 접는다.
  useEffect(() => {
    if (!loaded) return;
    let t = 0;
    const onResize = () => {
      window.clearTimeout(t);
      // 크기 변경은 연속으로 오고, 끝난 뒤의 값만 뜻이 있다.
      t = window.setTimeout(() => useSettings.getState().clampAll({ w: window.innerWidth, h: window.innerHeight }), 300);
    };
    window.addEventListener("resize", onResize);
    return () => { window.clearTimeout(t); window.removeEventListener("resize", onResize); };
  }, [loaded]);

  // 히트 영역: 잠금 상태에서 위젯 밖 클릭은 바탕화면(아이콘)으로 통과시킨다.
  useEffect(() => {
    if (!loaded) return;
    const rects = [
      ...instances.map((i) => ({ x: i.x, y: i.y, w: i.w, h: i.h })),
      ...Object.values(overlayRects),
    ];
    // 다이얼로그는 화면 전체에 배경을 깐다 — 위젯 사각형만 받으면 배경 클릭이 바탕화면으로 빠진다.
    invoke("set_hit_regions", { rects, enabled: locked && !settingsOpen && openModals === 0 }).catch(console.warn);
  }, [loaded, instances, overlayRects, locked, settingsOpen, openModals]);

  if (!loaded) return null;
  return (
    <>
      <Canvas />
      {!locked && (
        <div className="edit-bar">
          {selection.length > 1
            ? `${selection.length}개 선택 — 하나를 끌면 함께 움직입니다 · Esc: 선택 해제`
            : "편집 모드 — 헤더 드래그: 이동 · 빈 곳 드래그: 여러 개 선택 · Ctrl/Shift 클릭: 추가 · 테두리·모서리 드래그: 크기"}
          <button onClick={() => openSettings(null)}>⚙ 설정<UpdateDot className="inline" /></button>
          <button onClick={() => setLocked(true)}>🔒 잠금</button>
        </div>
      )}
      <Onboarding />
      <SettingsPanel />
      <WidgetFlowHost />
      <Toasts />
    </>
  );
}
