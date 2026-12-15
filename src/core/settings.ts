import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { enable as enableAutostart, disable as disableAutostart } from "@tauri-apps/plugin-autostart";
import { clampToBounds } from "./layout";
import { cardBorderColorCss, normalizeBorderColor, type BorderColor } from "./borderColor";
import { WIDGETS, widgetById } from "../widgets/registry";
import { defaultsOf, type WidgetSettings } from "../widgets/types";
import { showToast } from "./toast";

export type ThemeMode = "translucent" | "solid";
/** 글자·표면 색 계열. "auto" 는 OS 테마를 따라간다. */
export type Palette = "dark" | "light" | "auto";
/** 카드의 테두리·그림자 프리셋. */
export type CardStyle = "glass" | "minimal" | "borderless" | "none";

export interface WidgetInstance {
  id: string;        // 인스턴스 id (uuid)
  widgetId: string;  // WidgetDefinition.id
  x: number; y: number; w: number; h: number; // px (창 좌표 = 작업영역 좌표)
  settings: WidgetSettings;
  /** 인스턴스별 강조색 덮어쓰기. 비어있으면 전역 accent 사용. */
  accent?: string;
}

export interface Persisted {
  themeMode: ThemeMode;
  palette: Palette;
  cardStyle: CardStyle;
  /**
   * 카드 표면의 불투명도 0~100. 낮출수록 뒤의 바탕화면이 비친다.
   * (0.4.x 의 `blurStrength` 는 0.5.0 에서 기능과 함께 없어졌다 — `persistedFrom` 이 버린다.)
   */
  surfaceOpacity: number;
  /** 카드 모서리 반경 px. */
  cornerRadius: number;
  /**
   * 카드 테두리 진하기 0~100. 기본 65 — 배경화면 위에서 카드 경계가 묻히지 않는 값이다.
   * 0 이면 거의 안 보이는 실선, 100 이면 편집 모드 링에 가까울 만큼 또렷하다.
   */
  borderStrength: number;
  /** 카드 테두리 두께 px 1~6. 진하기와 따로 둔다 — 두께와 진하기는 다른 축이다. */
  borderWidth: number;
  /** 카드 테두리 색 — "auto"(팔레트) · "accent" · "#rrggbb" (`core/borderColor.ts`). */
  borderColor: BorderColor;
  accent: string;
  gridSnap: number;
  /** 위젯 내용을 크기에 맞춰 확대/축소 */
  autoScale: boolean;
  /** 캔버스로 쓸 모니터 장치명. null = 주 모니터 */
  canvasMonitor: string | null;
  /** Windows 시작 시 실행. 기본 true — 사용자가 끄면 false 로 기억한다. */
  autostart: boolean;
  /**
   * 첫 실행 안내 카드를 닫았는가. **이 키가 없는 옛 저장값은 참으로 본다** — 이미 쓰던 사람에게
   * 업데이트 후 갑자기 "시작하기" 가 뜨면 안 된다. 새로 설치한 사람(저장값 없음)만 거짓으로 시작한다.
   */
  onboarded: boolean;
  instances: WidgetInstance[];
}

interface State extends Persisted {
  loaded: boolean;
  locked: boolean;           // 편집 잠금 (저장 안 함, 시작 시 항상 잠김)
  settingsOpen: boolean;
  selected: string | null;   // 설정 패널에서 보는 인스턴스
  /** 편집 모드에서 고른 위젯들 (여러 개 동시 이동). 저장 안 함 — 잠그면 비운다. */
  selection: string[];
  /** 위젯 사각형 밖으로 펼쳐지는 팝업(폴더 등)의 히트 영역. 저장 안 함. */
  overlayRects: Record<string, Rect>;
  /** 배경화면을 어디서 얻었는지 — 설정 패널에 보여준다. 저장 안 함. */
  /**
   * 지금 진행 중인 위젯 추가/삭제 단계 (`WidgetDefinition.addFlow`/`removeFlow`).
   * `components/WidgetFlowHost` 가 이걸 보고 해당 위젯의 단계를 띄운다. 저장 안 함.
   */
  flow: WidgetFlow | null;

  load(): Promise<void>;
  setThemeMode(m: ThemeMode): void;
  toggleTheme(): void;
  setPalette(p: Palette): void;
  setCardStyle(c: CardStyle): void;
  setSurfaceOpacity(v: number): void;
  setCornerRadius(v: number): void;
  setBorderStrength(v: number): void;
  setBorderWidth(v: number): void;
  setBorderColor(c: BorderColor): void;
  setAccent(c: string): void;
  setAutoScale(v: boolean): void;
  setCanvasMonitor(name: string | null): void;
  setAutostart(v: boolean): Promise<void>;
  /** 안내 카드를 닫는다 (다시 뜨지 않는다). `false` 로 다시 보이게 한다. */
  setOnboarded(v: boolean): void;
  setLocked(v: boolean): void;
  openSettings(instanceId?: string | null): void;
  closeSettings(): void;
  addWidget(widgetId: string): void;
  /** 추가 단계를 마쳤다 — 고른 설정을 반영한다. */
  finishAdd(instanceId: string, patch: WidgetSettings): void;
  /** 추가 단계를 취소했다 — 방금 놓은 위젯을 흔적 없이 걷어낸다. */
  cancelAdd(instanceId: string): void;
  /**
   * 사용자가 지우기를 눌렀다. 위젯에 `removeFlow` 가 있으면 그 단계를 먼저 띄우고,
   * 없으면 바로 지운 뒤 실행 취소 토스트를 보여 준다. **UI 는 항상 이것을 부른다.**
   */
  requestRemove(instanceId: string): void;
  cancelRemove(): void;
  /** 실제로 지운다. 기본은 실행 취소 토스트를 함께 띄운다. */
  removeWidget(instanceId: string, opts?: { undo?: boolean }): void;
  resetLayout(): void;
  moveResize(instanceId: string, rect: Partial<Pick<WidgetInstance, "x" | "y" | "w" | "h">>): void;
  /** 여러 위젯을 한 번에 옮긴다 (마키 선택 후 드래그). */
  moveMany(moves: { id: string; x: number; y: number }[]): void;
  clampAll(bounds: { w: number; h: number }): void;
  setSelection(ids: string[]): void;
  toggleSelected(id: string): void;
  clearSelection(): void;
  updateWidgetSettings(instanceId: string, patch: WidgetSettings): void;
  setInstanceAccent(instanceId: string, accent: string | null): void;
  setOverlayRect(id: string, rect: Rect | null): void;
}

const store = new LazyStore("settings.json");
const KEY = "v1";

const prefersDark = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

/**
 * "auto" 를 실제 팔레트로 푼다.
 * `systemPrefersDark` 는 테스트에서 주입한다 — 생략하면 OS 설정을 읽고,
 * matchMedia 가 없는 환경(SSR·테스트)에서는 다크로 본다.
 */
export const resolvePalette = (
  p: Palette,
  systemPrefersDark: boolean = prefersDark()?.matches !== false,
): "dark" | "light" => (p === "auto" ? (systemPrefersDark ? "dark" : "light") : p);

type ThemeBits = Pick<
  Persisted,
  | "themeMode" | "palette" | "cardStyle" | "accent"
  | "surfaceOpacity" | "cornerRadius" | "borderStrength" | "borderWidth" | "borderColor"
>;

function applyTheme(s: ThemeBits) {
  const d = document.documentElement;
  d.dataset.themeMode = s.themeMode;
  d.dataset.palette = resolvePalette(s.palette);
  d.dataset.cardStyle = s.cardStyle;
  d.style.setProperty("--accent", s.accent);
  d.style.setProperty("--surface-alpha", String(clamp(s.surfaceOpacity, 0, 100) / 100));
  d.style.setProperty("--radius", `${clamp(s.cornerRadius, 0, 40)}px`);
  d.style.setProperty("--border-k", String(clamp(s.borderStrength, 0, 100) / 100));
  d.style.setProperty("--border-w", `${clamp(s.borderWidth, 1, 6)}px`);
  const cardBorder = cardBorderColorCss(s.borderColor, s.borderStrength);
  if (cardBorder) d.style.setProperty("--card-border-color", cardBorder);
  else d.style.removeProperty("--card-border-color");
}

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;

// palette 가 "auto" 일 때 OS 테마 변경을 따라간다.
if (typeof window !== "undefined") {
  prefersDark()?.addEventListener("change", () => {
    const s = useSettings.getState();
    if (s.loaded && s.palette === "auto") applyTheme(s);
  });
}

let saveTimer: number | undefined;
let pending: (() => State) | null = null;
async function flush() {
  if (!pending) return;
  const s = pending();
  pending = null;
  const data: Persisted = {
    themeMode: s.themeMode, palette: s.palette, cardStyle: s.cardStyle,
    surfaceOpacity: s.surfaceOpacity, cornerRadius: s.cornerRadius,
    borderStrength: s.borderStrength, borderWidth: s.borderWidth, borderColor: s.borderColor,
    accent: s.accent, gridSnap: s.gridSnap, autoScale: s.autoScale,
    canvasMonitor: s.canvasMonitor, autostart: s.autostart, onboarded: s.onboarded, instances: s.instances,
  };
  await store.set(KEY, data);
  await store.save();
}
/** 모든 변경은 디스크에 저장된다 (150ms 디바운스, 창이 닫히거나 숨겨질 때는 즉시). */
function persist(get: () => State) {
  pending = get;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { flush().catch(console.warn); }, 150);
}
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => { window.clearTimeout(saveTimer); flush().catch(console.warn); });
  // 트레이 "종료" — 백엔드가 400ms 뒤 프로세스를 끝내므로 그 전에 즉시 저장
  listen("ui://quit", () => { window.clearTimeout(saveTimer); flush().catch(console.warn); }).catch(() => {});
  document.addEventListener("visibilitychange", () => { if (document.hidden) { window.clearTimeout(saveTimer); flush().catch(console.warn); } });
}

type R = { x: number; y: number; w: number; h: number };
export type Rect = R;
export const overlaps = (a: R, b: R) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** 지금 창 크기. 창이 없거나(테스트) 아직 0 이면 흔한 1080p 작업영역으로 본다. */
const viewport = () => ({
  w: (typeof window !== "undefined" && window.innerWidth) || 1920,
  h: (typeof window !== "undefined" && window.innerHeight) || 1040,
});

/**
 * 기존 위젯과 겹치지 않고 **기본 배치와 같은 간격(`GAP`)** 을 두는 첫 자리 (위→아래, 왼→오른).
 * 못 찾으면 (24,24).
 *
 * 후보는 여백(24)과 기존 위젯의 오른쪽·아래 변 + 간격뿐이다 — 들어갈 자리가 있다면 그 사각형을
 * 왼쪽·위로 밀어 붙였을 때 반드시 이 좌표들 중 하나에 멈추므로 빠뜨리는 자리가 없다.
 * (예전에는 40px 격자를 훑어 새 위젯이 이웃에 딱 붙거나 들쭉날쭉 떨어졌다.)
 */
export function findFreeSlot(existing: R[], w: number, h: number, bounds = viewport()): { x: number; y: number } {
  const M = DEFAULT_MARGIN;
  const fits = (x: number, y: number) =>
    x + w <= bounds.w - M && y + h <= bounds.h - M &&
    !existing.some((e) => overlaps({ x: x - GAP, y: y - GAP, w: w + 2 * GAP, h: h + 2 * GAP }, e));
  const edges = (vals: number[]) => [...new Set(vals)].filter((v) => v >= M).sort((a, b) => a - b);
  const xs = edges([M, ...existing.map((e) => e.x + e.w + GAP)]);
  const ys = edges([M, ...existing.map((e) => e.y + e.h + GAP)]);
  for (const y of ys) for (const x of xs) if (fits(x, y)) return { x, y };
  return { x: M, y: M };
}

/** 구버전 저장값 마이그레이션 (사용자가 직접 고르지 않은 옛 기본값만 바꾼다). */
export function migrate(widgetId: string, saved: WidgetSettings, instanceId = ""): WidgetSettings {
  const out = { ...saved };
  // 시계 v1 기본값(dots + long)은 블록 스타일 도입 전 값 → 새 기본으로
  if (widgetId === "clock" && !("blockColor" in out)) {
    if (out.digitStyle === "dots") out.digitStyle = "blocks";
    if (out.dateFormat === "long") out.dateFormat = "mono";
  }
  // 시계 블록 색 옛 하드코딩 기본값("#4fd1c5") → 빈 값(전역/위젯 강조색 사용)
  if (widgetId === "clock" && out.blockColor === "#4fd1c5") out.blockColor = "";
  // GitHub v1 의 "CI 상태"(showChecks)는 저장소 줄로 흡수됐다 — 꺼 뒀던 사람이
  // 갑자기 목록을 보게 되지 않도록 그 뜻을 새 키로 옮긴다.
  if (widgetId === "github" && "showChecks" in out && !("showRepos" in out)) out.showRepos = out.showChecks;
  // 폴더 v1 은 경로 칸 하나였다 ("비우면 자동 생성"). 이제 두 모드가 나뉘었으므로 저장된
  // 경로가 무엇이었는지로 가른다 — 전용 폴더의 경로는 `.../folders/<인스턴스 id>` 로 끝난다.
  // 그 경우 `dir` 은 지운다. 남겨 두면 다른 PC 에서 남의 계정 경로를 연결하려 든다.
  if (widgetId === "folder" && !("source" in out)) {
    const dir = String(out.dir ?? "").trim();
    const managed = !dir
      || (!!instanceId && dir.replace(/\\/g, "/").toLowerCase().endsWith(`/folders/${instanceId.toLowerCase()}`));
    out.source = managed ? "managed" : "link";
    if (managed) out.dir = "";
  }
  return out;
}

/** 설정 위젯은 톱니바퀴만 있는 정사각형이어야 한다 — 옛 저장값(직사각형)을 기본 크기로 보정한다. */
export function normalizeSettingsSize(instances: WidgetInstance[]): WidgetInstance[] {
  const def = widgetById("settings");
  if (!def) return instances;
  return instances.map((i) => {
    if (i.widgetId !== "settings" || i.w === i.h) return i;
    return { ...i, w: def.defaultSize.w, h: def.defaultSize.h };
  });
}

/** singleton 위젯(설정)이 없으면 빈 자리에 하나 추가한다 — 제목줄이 없어 설정 진입점이 반드시 있어야 한다. */
export function ensureSingletons(instances: WidgetInstance[]): WidgetInstance[] {
  const out = [...instances];
  for (const def of WIDGETS) {
    if (!def.singleton || out.some((i) => i.widgetId === def.id)) continue;
    const { w, h } = def.defaultSize;
    const { x, y } = findFreeSlot(out, w, h);
    out.push({ id: crypto.randomUUID(), widgetId: def.id, x, y, w, h, settings: defaultsOf(def.settingsSchema) });
  }
  return out;
}

export type WidgetFlow = { kind: "add" | "remove"; instanceId: string };

/** 목록에서 하나를 뺀다. 되돌릴 때 같은 자리(그리기 순서)에 넣을 수 있게 위치도 돌려준다. */
export function removeInstance(list: WidgetInstance[], id: string): { next: WidgetInstance[]; removed: WidgetInstance | null; index: number } {
  const index = list.findIndex((i) => i.id === id);
  if (index < 0) return { next: list, removed: null, index: -1 };
  return { next: [...list.slice(0, index), ...list.slice(index + 1)], removed: list[index], index };
}

/**
 * 지운 위젯을 되살린다. 같은 id 로 돌아오므로 그 위젯의 데이터(메모 목록·폴더)가 그대로 이어진다.
 * 그 사이 같은 id 가 이미 돌아와 있으면(두 번 눌림) 그대로 둔다. `index` 가 범위를 벗어나면 끝에 붙인다.
 */
export function restoreInstance(list: WidgetInstance[], inst: WidgetInstance, index: number): WidgetInstance[] {
  if (list.some((i) => i.id === inst.id)) return list;
  const at = index >= 0 && index <= list.length ? index : list.length;
  return [...list.slice(0, at), inst, ...list.slice(at)];
}

/** 저장값으로 안내 카드를 이미 봤는지 판단한다. 저장값이 없으면(새 설치) 아직이고, 키가 없는 옛 저장값은 본 것으로 친다. */
export function onboardedFrom(saved: { onboarded?: unknown } | null | undefined): boolean {
  if (!saved) return false;
  return saved.onboarded !== false;
}

/** 예전 버전이 저장했지만 지금은 쓰지 않는 키. 상태로 들여오지 않고, 다음 저장 때 디스크에서도 빠진다. */
const REMOVED_KEYS = [
  "blurStrength", // 0.5.0 — 배경화면 블러 제거 (라이브 배경화면과 어긋남)
] as const;

/**
 * 디스크의 저장값(없거나 옛 버전일 수 있다)을 기본값으로 채운 `Persisted` 로 만든다.
 * 없어진 키는 버린다 — 옛 저장값을 읽어도 오류가 나지 않고, 0.4.x 로 되돌려도
 * 그쪽이 기본값으로 채우므로 양방향으로 안전하다.
 */
export function persistedFrom(saved: Partial<Persisted> | null | undefined): Persisted {
  const rest: Record<string, unknown> = { ...saved };
  for (const k of REMOVED_KEYS) delete rest[k];
  return {
    themeMode: "translucent", palette: "dark", cardStyle: "glass",
    surfaceOpacity: 62, cornerRadius: 16, borderStrength: 65, borderWidth: 1,
    accent: "#7c9cff", gridSnap: 8, autoScale: true, canvasMonitor: null, autostart: true,
    ...(rest as Partial<Persisted>),
    // 저장값을 믿지 않는다 — 모르는 값은 "auto" (옛 버전엔 키가 없다)
    borderColor: normalizeBorderColor(saved?.borderColor),
    onboarded: onboardedFrom(saved),
    instances: saved?.instances ?? defaultInstances(),
  };
}

/**
 * 처음 켠 사람이 보는 배치 — 로그인·키 없이 바로 값이 나오는 위젯만 둔다
 * (Claude 사용량·Spotify·GitHub 는 로그인부터 요구해 첫 화면이 "빈 카드 + 로그인 버튼" 이 된다).
 *
 * 세 열: 시계·날씨·메모 | 캘린더 | 시스템, 톱니는 오른쪽 위 모서리.
 * 톱니 자리를 화면 폭에서 계산하는 이유: 고정 x 로 두면 좁은 화면에서 밖으로, 넓은 화면에서 한가운데로 간다.
 * 1366×728 작업영역(가장 흔한 작은 노트북)에서도 겹치지 않고 다 들어간다 — 테스트로 지킨다.
 */
export const DEFAULT_MARGIN = 24;
const GAP = 16;
export function defaultInstances(bounds = viewport()): WidgetInstance[] {
  const size = (id: string) => widgetById(id)?.defaultSize ?? { w: 200, h: 120 };
  const mk = (widgetId: string, x: number, y: number): WidgetInstance =>
    ({ id: crypto.randomUUID(), widgetId, x, y, ...size(widgetId), settings: defaultsOf(widgetById(widgetId)?.settingsSchema) });
  const M = DEFAULT_MARGIN;
  const col1 = size("clock").w;
  const col2x = M + col1 + GAP;
  const col3x = col2x + size("calendar").w + GAP;
  const gear = size("settings");
  return [
    mk("clock", M, M),
    mk("weather", M, M + size("clock").h + GAP),
    mk("notes", M, M + size("clock").h + GAP + size("weather").h + GAP),
    mk("calendar", col2x, M),
    mk("sysmon", col3x, M),
    mk("settings", Math.max(col3x + size("sysmon").w + GAP, bounds.w - M - gear.w), M),
  ];
}

export const useSettings = create<State>((set, get) => ({
  themeMode: "translucent",
  palette: "dark",
  cardStyle: "glass",
  surfaceOpacity: 62,
  cornerRadius: 16,
  borderStrength: 65,
  borderWidth: 1,
  borderColor: "auto",
  accent: "#7c9cff",
  gridSnap: 8,
  autoScale: true,
  canvasMonitor: null,
  autostart: true,
  onboarded: true,
  instances: [],
  loaded: false,
  locked: true,
  settingsOpen: false,
  selected: null,
  selection: [],
  overlayRects: {},
  flow: null,

  async load() {
    const saved = await store.get<Partial<Persisted>>(KEY);
    const s = persistedFrom(saved);
    // 레지스트리에서 사라진 위젯은 버리고, 스키마 기본값은 채운다.
    const known = s.instances
      .filter((i) => widgetById(i.widgetId))
      .map((i) => ({ ...i, settings: { ...defaultsOf(widgetById(i.widgetId)!.settingsSchema), ...migrate(i.widgetId, i.settings, i.id) } }));
    const singletoned = ensureSingletons(known);
    const normalized = normalizeSettingsSize(singletoned);
    // 다른 해상도·배율·모니터에서 저장된 배치는 화면 밖에 남을 수 있다 — 보이는 자리로 접는다.
    //
    // **접은 결과를 그 자리에서 저장하지는 않는다.** 이 시점의 `window.innerWidth` 가 아직
    // 작업영역 크기가 아닐 수 있다 (백엔드 `fit_to_work_area` 가 실패했거나 늦은 경우 창은
    // `tauri.conf.json` 의 1100×700 이다). 그 크기로 접어 저장해 버리면 넓은 화면에서 짜 둔
    // 배치가 한 번에 뭉개지고 되돌릴 수 없다. 화면에 보이는 것만 고치고, 디스크에는
    // 사용자가 실제로 무언가를 옮겼을 때 함께 적힌다.
    set({ ...s, instances: normalized, loaded: true });
    applyTheme(s);
    invoke("set_canvas_monitor", { name: s.canvasMonitor }).catch(console.warn);
    // 자동 시작 등록은 백엔드(autostart.rs::sync)가 시작 시 `autostart` 값에 맞춰 처리한다.
    const resized = normalized.some((i, idx) => i.w !== singletoned[idx].w || i.h !== singletoned[idx].h);
    if (!saved || s.instances.length !== known.length || resized) persist(get);
  },
  setThemeMode(themeMode) { set({ themeMode }); applyTheme(get()); persist(get); },
  toggleTheme() { get().setThemeMode(get().themeMode === "solid" ? "translucent" : "solid"); },
  setPalette(palette) { set({ palette }); applyTheme(get()); persist(get); },
  setCardStyle(cardStyle) { set({ cardStyle }); applyTheme(get()); persist(get); },
  setSurfaceOpacity(surfaceOpacity) { set({ surfaceOpacity }); applyTheme(get()); persist(get); },
  setCornerRadius(cornerRadius) { set({ cornerRadius }); applyTheme(get()); persist(get); },
  setBorderStrength(borderStrength) { set({ borderStrength }); applyTheme(get()); persist(get); },
  setBorderWidth(borderWidth) { set({ borderWidth }); applyTheme(get()); persist(get); },
  setBorderColor(c) { set({ borderColor: normalizeBorderColor(c) }); applyTheme(get()); persist(get); },
  setAccent(accent) { set({ accent }); applyTheme(get()); persist(get); },
  setAutoScale(autoScale) { set({ autoScale }); persist(get); },
  setCanvasMonitor(canvasMonitor) {
    set({ canvasMonitor });
    invoke("set_canvas_monitor", { name: canvasMonitor }).catch(console.warn);
    persist(get);
  },
  async setAutostart(autostart) {
    set({ autostart });
    persist(get);
    if (import.meta.env.DEV) return;
    await (autostart ? enableAutostart() : disableAutostart());
  },
  setOnboarded(onboarded) { set({ onboarded }); persist(get); },
  // 잠그면 선택은 의미가 없다 — 다음 편집이 항상 빈 선택에서 시작하도록 비운다.
  setLocked(locked) { set(locked ? { locked, selection: [] } : { locked }); },
  openSettings(instanceId = null) { set({ settingsOpen: true, selected: instanceId }); },
  closeSettings() { set({ settingsOpen: false, selected: null }); },
  addWidget(widgetId) {
    const def = widgetById(widgetId);
    if (!def) return;
    if (def.singleton && get().instances.some((i) => i.widgetId === widgetId)) return;
    const { w, h } = def.defaultSize;
    const { x, y } = findFreeSlot(get().instances, w, h);
    const inst: WidgetInstance = { id: crypto.randomUUID(), widgetId, x, y, w, h, settings: defaultsOf(def.settingsSchema) };
    set({
      instances: [...get().instances, inst],
      locked: false,
      // 추가 단계가 있는 위젯은 설정 패널을 닫고 그 단계를 띄운다 — 두 모달이 겹치면 어느 쪽에 답하는지 헷갈린다.
      ...(def.addFlow ? { flow: { kind: "add" as const, instanceId: inst.id }, settingsOpen: false, selected: null } : {}),
    });
    persist(get);
  },
  finishAdd(instanceId, patch) {
    if (get().flow?.instanceId === instanceId) set({ flow: null });
    if (Object.keys(patch).length) get().updateWidgetSettings(instanceId, patch);
  },
  cancelAdd(instanceId) {
    if (get().flow?.instanceId === instanceId) set({ flow: null });
    get().removeWidget(instanceId, { undo: false });
  },
  requestRemove(instanceId) {
    const inst = get().instances.find((i) => i.id === instanceId);
    const def = inst && widgetById(inst.widgetId);
    if (!inst || !def || def.singleton) return;
    if (def.removeFlow) set({ flow: { kind: "remove", instanceId } });
    else get().removeWidget(instanceId);
  },
  cancelRemove() {
    if (get().flow?.kind === "remove") set({ flow: null });
  },
  removeWidget(instanceId, opts = {}) {
    const def = widgetById(get().instances.find((i) => i.id === instanceId)?.widgetId ?? "");
    if (!def || def.singleton) return;
    const { next, removed, index } = removeInstance(get().instances, instanceId);
    if (!removed) return;
    const flow = get().flow;
    set({
      instances: next,
      selected: get().selected === instanceId ? null : get().selected,
      selection: get().selection.filter((id) => id !== instanceId),
      flow: flow?.instanceId === instanceId ? null : flow,
    });
    persist(get);
    if (opts.undo === false) return;
    showToast({
      message: `'${def.title}' 위젯을 지웠어요`,
      action: { label: "되돌리기", run: () => { set({ instances: restoreInstance(get().instances, removed, index) }); persist(get); } },
    });
  },
  resetLayout() {
    // 확인 창 대신 되돌리기 — 묻는 것보다 되돌릴 수 있게 하는 편이 덜 귀찮고 더 안전하다.
    const before = get().instances;
    set({ instances: defaultInstances(), selected: null, selection: [] });
    persist(get);
    showToast({
      message: "기본 배치로 되돌렸어요",
      action: { label: "되돌리기", run: () => { set({ instances: before }); persist(get); } },
    });
  },
  moveResize(instanceId, rect) {
    set({ instances: get().instances.map((i) => (i.id === instanceId ? { ...i, ...rect } : i)) });
    persist(get);
  },
  moveMany(moves) {
    if (moves.length === 0) return;
    const by = new Map(moves.map((m) => [m.id, m]));
    set({ instances: get().instances.map((i) => { const m = by.get(i.id); return m ? { ...i, x: m.x, y: m.y } : i; }) });
    persist(get);
  },
  /**
   * 창 크기가 바뀌었다 — 화면 밖으로 나간 위젯을 안으로 접는다 (모니터 변경·해상도 변경).
   *
   * `load` 와 같은 이유로 **저장하지 않는다**: 잠깐 작아진 창에 맞춰 저장해 버리면 원래
   * 배치로 돌아갈 길이 없어진다. 사용자가 다음에 무언가를 옮길 때 함께 적힌다.
   */
  clampAll(bounds) {
    const cur = get().instances;
    const next = clampToBounds(cur, bounds);
    if (next.every((i, idx) => i === cur[idx])) return;
    set({ instances: next });
  },
  setSelection(selection) { set({ selection }); },
  toggleSelected(id) {
    const cur = get().selection;
    set({ selection: cur.includes(id) ? cur.filter((s) => s !== id) : [...cur, id] });
  },
  clearSelection() { if (get().selection.length) set({ selection: [] }); },
  updateWidgetSettings(instanceId, patch) {
    set({ instances: get().instances.map((i) => (i.id === instanceId ? { ...i, settings: { ...i.settings, ...patch } } : i)) });
    persist(get);
  },
  setInstanceAccent(instanceId, accent) {
    set({
      instances: get().instances.map((i) => {
        if (i.id !== instanceId) return i;
        if (!accent) { const { accent: _drop, ...rest } = i; return rest; }
        return { ...i, accent };
      }),
    });
    persist(get);
  },
  setOverlayRect(id, rect) {
    const next = { ...get().overlayRects };
    if (rect) next[id] = rect; else delete next[id];
    set({ overlayRects: next });
  },
}));

/** 위젯 크기에 따른 내용 배율. autoScale 이 꺼져 있으면 1. */
export function contentScale(inst: WidgetInstance, autoScale: boolean): number {
  const def = widgetById(inst.widgetId);
  if (!autoScale || !def) return 1;
  return areaScale(inst.w, inst.h, def.defaultSize.w, def.defaultSize.h);
}

/**
 * 카드 **면적** 기준 배율 — 기본 크기와 넓이가 같으면 1.
 *
 * 예전엔 가로·세로 비율 중 작은 쪽을 썼다. 그러면 비율이 기본과 다른 카드(정사각형 날씨 등)는
 * 짧은 쪽에 맞춰 글자가 작아지고 긴 쪽이 텅 비었다. 면적 기준이면 긴 쪽 여유도 크기에 반영되고,
 * 그 결과 내용이 넘치면 `WidgetFrame` 의 넘침 보정이 실제로 재서 줄인다.
 * (위젯 안에서 "크기가 N 이상이면" 같은 문턱을 걷어낸 뒤에야 쓸 수 있었다 — 글자가 커지면
 * 그 문턱들이 보기를 바꿨다.)
 */
export function areaScale(w: number, h: number, defaultW: number, defaultH: number): number {
  if (!(defaultW > 0 && defaultH > 0)) throw new Error("defaultSize must be positive"); // 위젯 정의 버그
  const s = Math.sqrt((Math.max(0, w) * Math.max(0, h)) / (defaultW * defaultH));
  return Math.max(0.6, Math.min(2.5, Math.round(s * 100) / 100));
}
