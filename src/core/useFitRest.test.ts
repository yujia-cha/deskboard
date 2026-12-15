import { describe, expect, it } from "vitest";
import { anyChildFits } from "./useFitRest";

describe("anyChildFits", () => {
  const rest = { left: 100, right: 300 };

  it("첫 열에 남은 자식이 있으면 들어간다", () => {
    // Arrange: 첫 자식은 첫 열(왼쪽 100), 둘째는 다음 열(300)로 밀림
    const kids = [{ left: 100, width: 200 }, { left: 300, width: 200 }];
    // Act + Assert
    expect(anyChildFits(rest, kids)).toBe(true);
  });

  it("모두 다음 열로 밀렸으면 안 들어간다", () => {
    expect(anyChildFits(rest, [{ left: 300, width: 200 }])).toBe(false);
  });

  it("너비 0(보초·숨은 요소)은 세지 않는다", () => {
    expect(anyChildFits(rest, [{ left: 100, width: 0 }])).toBe(false);
  });

  it("자식이 없으면 안 들어간 것으로 본다", () => {
    expect(anyChildFits(rest, [])).toBe(false);
  });
});
