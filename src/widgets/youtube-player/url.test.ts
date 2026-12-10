import { describe, expect, it } from "vitest";
import { embedUrl, parseYouTube } from "./url";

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

describe("embedUrl", () => {
  it("builds a nocookie embed with the origin", () => {
    // Arrange
    const ref = { videoId: "dQw4w9WgXcQ", listId: null };
    // Act
    const url = embedUrl(ref, "http://tauri.localhost");
    // Assert
    expect(url).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1&origin=http%3A%2F%2Ftauri.localhost");
  });

  it("uses videoseries for a playlist without a video and drops odd origins", () => {
    const url = embedUrl({ videoId: null, listId: "PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG" }, "tauri://localhost");
    expect(url).toBe("https://www.youtube-nocookie.com/embed/videoseries?rel=0&playsinline=1&list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG");
  });
});
