import { describe, expect, it } from "vitest";
import { HOME, MOBILE_BELOW_PX, overlaps, parseYouTube, startPage, isMobileView } from "./url";

describe("parseYouTube", () => {
  it("reads the common link shapes", () => {
    // Arrange / Act / Assert
    expect(parseYouTube("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toEqual({ videoId: "dQw4w9WgXcQ", listId: null });
    expect(parseYouTube("youtu.be/dQw4w9WgXcQ?t=42")).toEqual({ videoId: "dQw4w9WgXcQ", listId: null });
    expect(parseYouTube("https://youtube.com/shorts/dQw4w9WgXcQ")?.videoId).toBe("dQw4w9WgXcQ");
    expect(parseYouTube("https://m.youtube.com/live/dQw4w9WgXcQ")?.videoId).toBe("dQw4w9WgXcQ");
    expect(parseYouTube("dQw4w9WgXcQ")).toEqual({ videoId: "dQw4w9WgXcQ", listId: null });
  });

  it("keeps the playlist from YouTube Music and playlist pages", () => {
    expect(parseYouTube("https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ"))
      .toEqual({ videoId: "dQw4w9WgXcQ", listId: "RDAMVMdQw4w9WgXcQ" });
    expect(parseYouTube("https://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG"))
      .toEqual({ videoId: null, listId: "PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG" });
  });

  it("rejects empty input, other sites and malformed ids", () => {
    expect(parseYouTube("   ")).toBeNull();
    expect(parseYouTube("https://example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseYouTube("https://evil.youtube.com.example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseYouTube("https://www.youtube.com/watch?v=short")).toBeNull();
    expect(parseYouTube("https://www.youtube.com/watch?v=dQw4w9WgXcQ\"><script>")).toBeNull();
    expect(parseYouTube("not a url at all")).toBeNull();
  });
});

describe("startPage", () => {
  it("opens the watch page of a pasted video, keeping its playlist", () => {
    // Arrange
    const link = "https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG";
    // Act
    const url = startPage(link);
    // Assert
    expect(url).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG");
  });

  it("opens a playlist page, and the home page for empty or unreadable links", () => {
    expect(startPage("https://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG"))
      .toBe("https://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG");
    expect(startPage("")).toBe(HOME);
    expect(startPage("https://evil.com/watch?v=dQw4w9WgXcQ")).toBe(HOME);
  });
});

describe("isMobileView", () => {
  it("switches to the mobile site below the threshold only in auto mode", () => {
    expect(isMobileView("auto", MOBILE_BELOW_PX - 1)).toBe(true);
    expect(isMobileView("auto", MOBILE_BELOW_PX)).toBe(false);
    expect(isMobileView("desktop", 200)).toBe(false);
    expect(isMobileView("mobile", 2000)).toBe(true);
  });
});

describe("overlaps", () => {
  it("detects overlap but not mere touching", () => {
    const a = { x: 0, y: 0, w: 100, h: 100 };
    expect(overlaps(a, { x: 50, y: 50, w: 100, h: 100 })).toBe(true);
    expect(overlaps(a, { x: 100, y: 0, w: 10, h: 10 })).toBe(false);
    expect(overlaps(a, { x: 200, y: 200, w: 10, h: 10 })).toBe(false);
  });
});
