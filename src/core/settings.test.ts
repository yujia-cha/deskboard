import { describe, expect, it } from "vitest";
import { DEFAULT_MARGIN, defaultInstances, findFreeSlot, migrate, onboardedFrom, overlaps, persistedFrom, removeInstance, resolvePalette, restoreInstance } from "./settings";

describe("layout", () => {
  it("default widgets do not overlap", () => {
    const list = defaultInstances();
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++)
        expect(overlaps(list[i], list[j]), `${list[i].widgetId} vs ${list[j].widgetId}`).toBe(false);
  });

  it("기본 배치는 로그인 없이 동작하는 위젯 + 톱니", () => {
    // Act
    const ids = defaultInstances({ w: 1920, h: 1040 }).map((i) => i.widgetId).sort();
    // Assert
    expect(ids).toEqual(["calendar", "clock", "notes", "settings", "sysmon", "weather"]);
  });

  it.each([
    { w: 1366, h: 728 },
    { w: 1920, h: 1040 },
    { w: 3840, h: 2100 },
  ])("기본 배치가 $w×$h 작업영역 안에 겹치지 않고 들어간다", (bounds) => {
    // Act
    const list = defaultInstances(bounds);
    // Assert
    for (const i of list) {
      expect(i.x, i.widgetId).toBeGreaterThanOrEqual(0);
      expect(i.y, i.widgetId).toBeGreaterThanOrEqual(0);
      expect(i.x + i.w, i.widgetId).toBeLessThanOrEqual(bounds.w);
      expect(i.y + i.h, i.widgetId).toBeLessThanOrEqual(bounds.h);
    }
    for (let a = 0; a < list.length; a++)
      for (let b = a + 1; b < list.length; b++) expect(overlaps(list[a], list[b])).toBe(false);
  });

  it("톱니는 오른쪽 위 모서리에 붙는다", () => {
    // Act
    const gear = defaultInstances({ w: 1920, h: 1040 }).find((i) => i.widgetId === "settings")!;
    // Assert
    expect(gear.x + gear.w).toBe(1920 - DEFAULT_MARGIN);
    expect(gear.y).toBe(DEFAULT_MARGIN);
  });

  it("아주 좁은 화면에서도 톱니가 다른 위젯 위에 놓이지 않는다", () => {
    // Act — 위젯 열보다 좁은 폭: 톱니는 화면 밖으로 밀리더라도(창 크기 맞춤이 접는다) 겹치지 않아야 한다
    const list = defaultInstances({ w: 800, h: 600 });
    const gear = list.find((i) => i.widgetId === "settings")!;
    // Assert
    expect(list.filter((i) => i !== gear).some((i) => overlaps(i, gear))).toBe(false);
  });

  it("findFreeSlot avoids existing widgets", () => {
    const existing = defaultInstances();
    const { x, y } = findFreeSlot(existing, 300, 200, { w: 1920, h: 1040 });
    expect(existing.some((e) => overlaps({ x, y, w: 300, h: 200 }, e))).toBe(false);
  });

  it("findFreeSlot 는 이웃과 기본 배치 간격(16px)을 둔다", () => {
    // Arrange
    const existing = defaultInstances({ w: 1920, h: 1040 });
    // Act
    const { x, y } = findFreeSlot(existing, 300, 200, { w: 1920, h: 1040 });
    // Assert: 사방으로 16px 늘린 사각형도 아무것과 겹치지 않는다
    expect(existing.some((e) => overlaps({ x: x - 16, y: y - 16, w: 332, h: 232 }, e))).toBe(false);
  });

  it("findFreeSlot 는 빈 화면에서 여백 자리, 옆 위젯 오른쪽 + 16px 에 붙여 놓는다", () => {
    expect(findFreeSlot([], 300, 200, { w: 1920, h: 1040 })).toEqual({ x: 24, y: 24 });
    expect(findFreeSlot([{ x: 24, y: 24, w: 300, h: 200 }], 300, 200, { w: 1920, h: 1040 })).toEqual({ x: 340, y: 24 });
  });

  it("findFreeSlot 는 오른쪽에 자리가 없으면 아래 줄로 내려간다 (경계값: 딱 맞는 폭)", () => {
    // 폭 24+300+16+300+24 = 664 — 두 번째가 딱 들어간다. 663 이면 아래로.
    expect(findFreeSlot([{ x: 24, y: 24, w: 300, h: 200 }], 300, 200, { w: 664, h: 1040 })).toEqual({ x: 340, y: 24 });
    expect(findFreeSlot([{ x: 24, y: 24, w: 300, h: 200 }], 300, 200, { w: 663, h: 1040 })).toEqual({ x: 24, y: 240 });
  });

  it("findFreeSlot falls back when nothing fits", () => {
    expect(findFreeSlot([{ x: 0, y: 0, w: 5000, h: 5000 }], 300, 200, { w: 1920, h: 1040 })).toEqual({ x: 24, y: 24 });
  });
});

describe("palette", () => {
  it("passes explicit choices through", () => {
    expect(resolvePalette("dark", false)).toBe("dark");
    expect(resolvePalette("light", true)).toBe("light");
  });

  it('resolves "auto" from the OS preference', () => {
    expect(resolvePalette("auto", true)).toBe("dark");
    expect(resolvePalette("auto", false)).toBe("light");
  });

  it("defaults to dark when the OS preference is unreadable", () => {
    // matchMedia 가 없는 환경에서 호출하면 다크로 떨어진다
    expect(resolvePalette("auto")).toBe("dark");
  });
});

describe("migrate", () => {
  it("carries the old GitHub CI toggle over to the repository list", () => {
    expect(migrate("github", { showChecks: false }).showRepos).toBe(false);
    expect(migrate("github", { showChecks: true }).showRepos).toBe(true);
  });

  it("does not overwrite a choice the user already made", () => {
    expect(migrate("github", { showChecks: false, showRepos: true }).showRepos).toBe(true);
  });

  it("leaves a fresh widget alone", () => {
    expect(migrate("github", {})).toEqual({});
  });
});

describe("migrate: 폴더의 두 모드", () => {
  it("전용 폴더였던 경로는 managed 로 접고 경로는 지운다", () => {
    const id = "abc-123";
    const out = migrate("folder", { dir: "C:\\Users\\me\\AppData\\Roaming\\com.user.deskboard\\folders\\" + id }, id);
    expect(out.source).toBe("managed");
    expect(out.dir).toBe("");
  });

  it("사용자가 직접 고른 폴더는 link 로 남는다", () => {
    const out = migrate("folder", { dir: "D:\\shortcuts" }, "abc-123");
    expect(out.source).toBe("link");
    expect(out.dir).toBe("D:\\shortcuts");
  });

  it("빈 경로는 managed", () => {
    expect(migrate("folder", { dir: "" }, "abc-123").source).toBe("managed");
  });

  it("이미 source 가 있으면 건드리지 않는다", () => {
    expect(migrate("folder", { source: "link", dir: "D:/x" }, "abc-123")).toEqual({ source: "link", dir: "D:/x" });
  });
});

describe("removeInstance / restoreInstance (지우기 되돌리기)", () => {
  const mk = (id: string) => ({ id, widgetId: "clock", x: 0, y: 0, w: 10, h: 10, settings: {} });

  it("removes one and reports where it was", () => {
    // Arrange
    const list = [mk("a"), mk("b"), mk("c")];
    // Act
    const r = removeInstance(list, "b");
    // Assert
    expect(r.next.map((i) => i.id)).toEqual(["a", "c"]);
    expect(r.removed?.id).toBe("b");
    expect(r.index).toBe(1);
  });

  it("does nothing for an unknown id", () => {
    const list = [mk("a")];
    const r = removeInstance(list, "zzz");
    expect(r.next).toBe(list);
    expect(r.removed).toBeNull();
  });

  it("restores at the same position with the same id (data stays linked)", () => {
    // Arrange
    const { next, removed, index } = removeInstance([mk("a"), mk("b"), mk("c")], "b");
    // Act
    const back = restoreInstance(next, removed!, index);
    // Assert
    expect(back.map((i) => i.id)).toEqual(["a", "b", "c"]);
  });

  it("appends when the old position no longer exists", () => {
    const back = restoreInstance([mk("a")], mk("b"), 5);
    expect(back.map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("does not duplicate when restored twice", () => {
    const once = restoreInstance([mk("a")], mk("b"), 1);
    expect(restoreInstance(once, mk("b"), 1)).toBe(once);
  });
});

describe("onboardedFrom (첫 실행 안내)", () => {
  it("저장값이 없으면(새 설치) 안내를 보여 준다", () => {
    expect(onboardedFrom(undefined)).toBe(false);
    expect(onboardedFrom(null)).toBe(false);
  });

  it("키가 없는 옛 저장값은 이미 쓰던 사람 — 안내하지 않는다", () => {
    expect(onboardedFrom({})).toBe(true);
  });

  it("닫기 전에 껐다 켜면 다시 보여 준다", () => {
    expect(onboardedFrom({ onboarded: false })).toBe(false);
  });

  it("닫은 뒤에는 다시 뜨지 않는다", () => {
    expect(onboardedFrom({ onboarded: true })).toBe(true);
  });
});

describe("persistedFrom (저장값 하위 호환)", () => {
  it("테두리 색은 저장값을 검증해 들인다 — 고른 색은 살리고 모르는 값은 auto", () => {
    expect(persistedFrom({ borderColor: "#AABBCC" } as never).borderColor).toBe("#aabbcc");
    expect(persistedFrom({ borderColor: "accent" } as never).borderColor).toBe("accent");
    expect(persistedFrom({ borderColor: "red; background:url(x)" } as never).borderColor).toBe("auto");
    expect(persistedFrom({} as never).borderColor).toBe("auto"); // 옛 버전 저장값엔 키가 없다
  });

  it("0.4.x 의 blurStrength 는 버리고 나머지 값은 그대로 둔다", () => {
    // Arrange
    const old = { surfaceOpacity: 40, blurStrength: 5, cornerRadius: 8, onboarded: true, instances: [] };

    // Act
    const s = persistedFrom(old as never);

    // Assert
    expect("blurStrength" in s).toBe(false);
    expect(s.surfaceOpacity).toBe(40);
    expect(s.cornerRadius).toBe(8);
    expect(s.instances).toEqual([]);
  });

  it("저장값이 없으면(새 설치) 기본값과 기본 배치를 쓴다", () => {
    // Arrange · Act
    const s = persistedFrom(undefined);

    // Assert
    expect(s.surfaceOpacity).toBe(62);
    expect(s.onboarded).toBe(false);
    expect(s.instances.map((i) => i.widgetId)).toEqual(defaultInstances().map((i) => i.widgetId));
  });

  it("비어 있는 옛 저장값에도 빠진 키를 기본값으로 채운다", () => {
    // Arrange
    const empty = {};

    // Act
    const s = persistedFrom(empty);

    // Assert
    expect(s.borderStrength).toBe(65);
    expect(s.onboarded).toBe(true); // 키가 없는 옛 저장값 = 이미 본 사람
  });
});
