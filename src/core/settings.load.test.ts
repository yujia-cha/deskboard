// load() 는 Tauri 저장소·DOM 을 만진다 — 둘 다 가짜로 바꿔 "불러온 배치가 정리된 채로 상태에 들어가는가" 만 본다.
import { beforeAll, describe, expect, it, vi } from "vitest";

const saved = {
  onboarded: true,
  instances: [
    // 시계 v1 의 옛 기본값 → migrate 가 새 기본값으로 바꿔야 한다
    { id: "c1", widgetId: "clock", x: 0, y: 0, w: 200, h: 120, settings: { digitStyle: "dots", dateFormat: "long" } },
    // 레지스트리에서 사라진 위젯 → 버려야 한다
    { id: "g1", widgetId: "gone-widget", x: 0, y: 0, w: 100, h: 100, settings: {} },
    // 톱니(singleton)는 없다 → 자동으로 하나 추가해야 한다
  ],
};

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class { get = async () => saved; set = async () => {}; save = async () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/plugin-autostart", () => ({ enable: async () => {}, disable: async () => {} }));

beforeAll(() => {
  const noop = () => {};
  const el = { dataset: {}, style: { setProperty: noop, removeProperty: noop }, setAttribute: noop, removeAttribute: noop };
  vi.stubGlobal("document", { documentElement: el, addEventListener: noop, removeEventListener: noop });
  vi.stubGlobal("window", {
    setTimeout, clearTimeout, setInterval, clearInterval,
    innerWidth: 1920, innerHeight: 1040, addEventListener: noop, removeEventListener: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  });
});

describe("useSettings.load", () => {
  it("정리한 배치(마이그레이션·톱니 추가·모르는 위젯 제거)를 상태에 넣는다", async () => {
    // Arrange
    const { useSettings } = await import("./settings");
    // Act
    await useSettings.getState().load();
    // Assert
    const inst = useSettings.getState().instances;
    expect(inst.some((i) => i.widgetId === "settings")).toBe(true);
    expect(inst.some((i) => i.widgetId === "gone-widget")).toBe(false);
    const clock = inst.find((i) => i.widgetId === "clock")!;
    expect(clock.settings.digitStyle).toBe("blocks");
    expect(clock.settings.dateFormat).toBe("mono");
  });
});
