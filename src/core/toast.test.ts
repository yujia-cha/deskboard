import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TOAST_TTL, amendToast, useToast } from "./toast";

describe("toast", () => {
  beforeEach(() => { vi.useFakeTimers(); useToast.getState().dismiss(); });
  afterEach(() => { vi.useRealTimers(); });

  it("disappears after its time-to-live", () => {
    // Arrange
    const id = useToast.getState().show({ message: "지웠어요" });
    // Act
    vi.advanceTimersByTime(TOAST_TTL - 1);
    const before = useToast.getState().current?.id;
    vi.advanceTimersByTime(1);
    // Assert
    expect(before).toBe(id);
    expect(useToast.getState().current).toBeNull();
  });

  it("a new toast replaces the old one, and the old timer cannot close the new one", () => {
    // Arrange
    useToast.getState().show({ message: "첫째" });
    vi.advanceTimersByTime(TOAST_TTL - 10);
    // Act
    const second = useToast.getState().show({ message: "둘째" });
    vi.advanceTimersByTime(20); // 첫째의 원래 마감 시각을 지난다
    // Assert
    expect(useToast.getState().current?.id).toBe(second);
  });

  it("runs the action once and closes", () => {
    // Arrange
    const run = vi.fn();
    const id = useToast.getState().show({ message: "x", action: { label: "되돌리기", run } });
    // Act
    useToast.getState().runAction(id);
    useToast.getState().runAction(id); // 두 번 눌러도
    // Assert
    expect(run).toHaveBeenCalledTimes(1);
    expect(useToast.getState().current).toBeNull();
  });

  it("ignores an action for a toast that was already replaced", () => {
    // Arrange
    const run = vi.fn();
    const old = useToast.getState().show({ message: "a", action: { label: "되돌리기", run } });
    useToast.getState().show({ message: "b" });
    // Act
    useToast.getState().runAction(old);
    // Assert
    expect(run).not.toHaveBeenCalled();
    expect(useToast.getState().current?.message).toBe("b");
  });

  it("dismiss with a stale id does not close the current toast", () => {
    const old = useToast.getState().show({ message: "a" });
    useToast.getState().show({ message: "b" });
    useToast.getState().dismiss(old);
    expect(useToast.getState().current?.message).toBe("b");
  });

  it("amendToast changes only the wording — the undo action and timer stay", () => {
    // Arrange
    const run = vi.fn();
    const id = useToast.getState().show({ message: "지웠어요", action: { label: "되돌리기", run } });
    // Act
    amendToast((m) => `${m} · 보관함에 넣었어요`);
    vi.advanceTimersByTime(TOAST_TTL - 1);
    useToast.getState().runAction(id);
    // Assert
    expect(run).toHaveBeenCalledTimes(1);
    useToast.getState().show({ message: "x" });
    expect(useToast.getState().current?.message).toBe("x");
  });

  it("amendToast with nothing on screen does nothing", () => {
    amendToast((m) => m + "!");
    expect(useToast.getState().current).toBeNull();
  });
});
