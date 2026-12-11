import { describe, expect, it } from "vitest";
import { clampVolume, DEFAULT_VOLUME, volumeIcon, wheelVolume } from "./volume";

describe("clampVolume", () => {
  it("keeps 0..100 and rounds", () => {
    // Arrange / Act / Assert
    expect(clampVolume(0)).toBe(0);
    expect(clampVolume(100)).toBe(100);
    expect(clampVolume(42.6)).toBe(43);
  });
  it("clips out-of-range values and falls back on garbage", () => {
    expect(clampVolume(-5)).toBe(0);
    expect(clampVolume(250)).toBe(100);
    expect(clampVolume(undefined)).toBe(DEFAULT_VOLUME);
    expect(clampVolume(Number.NaN)).toBe(DEFAULT_VOLUME);
    expect(clampVolume("50")).toBe(DEFAULT_VOLUME);
  });
});

describe("wheelVolume", () => {
  it("wheel up raises, down lowers, by 5", () => {
    expect(wheelVolume(50, -120)).toBe(55);
    expect(wheelVolume(50, 120)).toBe(45);
  });
  it("stops at the ends and ignores zero delta", () => {
    expect(wheelVolume(100, -1)).toBe(100);
    expect(wheelVolume(0, 1)).toBe(0);
    expect(wheelVolume(30, 0)).toBe(30);
  });
});

describe("volumeIcon", () => {
  it("shows muted for mute or zero, quiet below 50, loud otherwise", () => {
    expect(volumeIcon(80, true)).toBe("🔇");
    expect(volumeIcon(0, false)).toBe("🔇");
    expect(volumeIcon(49, false)).toBe("🔉");
    expect(volumeIcon(50, false)).toBe("🔊");
  });
});
