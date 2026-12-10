import { describe, expect, it } from "vitest";
import { cardBorderColorCss, normalizeBorderColor } from "./borderColor";

describe("normalizeBorderColor", () => {
  it("keeps the known modes and valid hex colors", () => {
    // Arrange / Act / Assert
    expect(normalizeBorderColor("auto")).toBe("auto");
    expect(normalizeBorderColor("accent")).toBe("accent");
    expect(normalizeBorderColor("#FF8800")).toBe("#ff8800");
  });

  it("falls back to auto for missing or broken values (older saves have no key)", () => {
    expect(normalizeBorderColor(undefined)).toBe("auto");
    expect(normalizeBorderColor("#fff")).toBe("auto");
    expect(normalizeBorderColor("red; background:url(x)")).toBe("auto");
    expect(normalizeBorderColor(42)).toBe("auto");
  });
});

describe("cardBorderColorCss", () => {
  it("returns null for auto so the palette border is used", () => {
    expect(cardBorderColorCss("auto", 65)).toBeNull();
  });

  it("mixes the picked color by the strength slider", () => {
    // Arrange
    const color = "#ff0000";
    // Act
    const css = cardBorderColorCss(color, 65);
    // Assert: 25 + 75 * 0.65 = 73.75 → 74%
    expect(css).toBe("color-mix(in srgb, #ff0000 74%, transparent)");
  });

  it("follows the accent variable", () => {
    expect(cardBorderColorCss("accent", 100)).toBe("color-mix(in srgb, var(--accent) 100%, transparent)");
  });

  it("clamps strength at the edges and keeps the color visible at 0", () => {
    expect(cardBorderColorCss("#00ff00", 0)).toBe("color-mix(in srgb, #00ff00 25%, transparent)");
    expect(cardBorderColorCss("#00ff00", 250)).toBe("color-mix(in srgb, #00ff00 100%, transparent)");
    expect(cardBorderColorCss("#00ff00", Number.NaN)).toBe("color-mix(in srgb, #00ff00 74%, transparent)");
  });
});
