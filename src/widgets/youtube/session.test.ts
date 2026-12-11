import { describe, expect, it } from "vitest";
import { classify, formatTime, pickSession, progressAt, type MediaSession } from "./session";

const s = (over: Partial<MediaSession>): MediaSession => ({
  app_id: "chrome.exe", title: "곡", artist: "", album: "", playing: false,
  position_ms: 0, duration_ms: 0, updated_at_ms: 0, thumb: null, is_current: false, ...over,
});

describe("classify", () => {
  it("recognizes YouTube Music before the browser that hosts its PWA", () => {
    // Arrange: 크롬 PWA 의 앱 id 는 브라우저 이름을 품고 있다
    const id = "Chrome._crx_cinhimbnkkaeohfgghhklpknlkffjgod";
    // Act
    const c = classify(id);
    // Assert
    expect(c).toEqual({ kind: "ytmusic", label: "YouTube Music" });
  });

  it("recognizes the YouTube PWA, desktop YT Music apps and browsers", () => {
    expect(classify("MSEdge._crx_agimnkijcaahngcdmfeangaknmldooml").kind).toBe("youtube");
    expect(classify("com.github.th-ch.youtube-music").kind).toBe("ytmusic");
    expect(classify("msedge.exe")).toEqual({ kind: "browser", label: "Edge" });
    expect(classify("308046B0AF4A39CB")).toEqual({ kind: "browser", label: "Firefox" });
  });

  it("labels other apps by their executable name", () => {
    expect(classify("Spotify.exe")).toEqual({ kind: "app", label: "Spotify" });
    expect(classify("")).toEqual({ kind: "app", label: "" });
  });
});

describe("pickSession", () => {
  it("returns null when nothing usable is playing", () => {
    expect(pickSession([], "youtube")).toBeNull();
    expect(pickSession([s({ title: "  " })], "youtube")).toBeNull();
  });

  it("hides non-browser apps like Spotify unless the filter is 'all'", () => {
    // Arrange
    const spotify = s({ app_id: "Spotify.exe", playing: true });
    // Act / Assert
    expect(pickSession([spotify], "youtube")).toBeNull();
    expect(pickSession([spotify], "all")).toBe(spotify);
  });

  it("prefers a playing session over a paused YouTube Music app", () => {
    const paused = s({ app_id: "com.github.th-ch.youtube-music", playing: false });
    const playing = s({ app_id: "chrome.exe", playing: true });
    expect(pickSession([paused, playing], "youtube")).toBe(playing);
  });

  it("breaks ties with the YouTube app, then the system's current session", () => {
    const browser = s({ app_id: "chrome.exe", playing: true, is_current: true });
    const ytm = s({ app_id: "com.github.th-ch.youtube-music", playing: true });
    expect(pickSession([browser, ytm], "youtube")).toBe(ytm);
    const a = s({ app_id: "chrome.exe" }), b = s({ app_id: "msedge.exe", is_current: true });
    expect(pickSession([a, b], "youtube")).toBe(b);
  });
});

describe("progressAt", () => {
  it("adds the time since the last update while playing", () => {
    // Arrange
    const now = 10_000;
    const st = { playing: true, position_ms: 30_000, duration_ms: 200_000, updated_at_ms: 7_000 };
    // Act / Assert
    expect(progressAt(st, now)).toBe(33_000);
  });

  it("does not move while paused or when the update time is unknown", () => {
    expect(progressAt({ playing: false, position_ms: 5_000, duration_ms: 9_000, updated_at_ms: 1 }, 99_999)).toBe(5_000);
    expect(progressAt({ playing: true, position_ms: 5_000, duration_ms: 9_000, updated_at_ms: 0 }, 99_999)).toBe(5_000);
  });

  it("clamps to [0, duration] even with clock skew", () => {
    expect(progressAt({ playing: true, position_ms: 8_000, duration_ms: 9_000, updated_at_ms: 0 + 1, }, 50_000)).toBe(9_000);
    expect(progressAt({ playing: true, position_ms: -500, duration_ms: 9_000, updated_at_ms: 2_000 }, 1_000)).toBe(0);
    expect(progressAt({ playing: true, position_ms: 1_000, duration_ms: 0, updated_at_ms: 1_000 }, 4_000)).toBe(4_000);
  });
});

describe("formatTime", () => {
  it("formats minutes, hours and negatives", () => {
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(-3_000)).toBe("0:00");
    expect(formatTime(220_000)).toBe("3:40");
    expect(formatTime(3_725_000)).toBe("1:02:05");
  });
});
