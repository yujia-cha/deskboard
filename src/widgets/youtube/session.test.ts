import { describe, expect, it } from "vitest";
import { classify, pickSession, toTimeline, type MediaSession } from "./session";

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

describe("own sessions", () => {
  it("never shows what the dashboard itself plays (YouTube player widget)", () => {
    // Arrange: 웹뷰 런타임은 msedge 로 시작하지만 브라우저가 아니다
    const self = s({ app_id: "msedgewebview2.exe", playing: true });
    const ours = s({ app_id: "com.user.deskboard", playing: true });
    // Act / Assert
    expect(classify(self.app_id).kind).toBe("self");
    expect(pickSession([self, ours], "youtube")).toBeNull();
    expect(pickSession([self, ours], "all")).toBeNull();
  });

  it("prefers YouTube Music over the YouTube app when both play", () => {
    const yt = s({ app_id: "MSEdge._crx_agimnkijcaahngcdmfeangaknmldooml", playing: true, is_current: true });
    const ytm = s({ app_id: "Chrome._crx_cinhimbnkkaeohfgghhklpknlkffjgod", playing: true });
    expect(pickSession([yt, ytm], "youtube")).toBe(ytm);
  });
});

describe("toTimeline", () => {
  it("maps the session's timeline fields", () => {
    expect(toTimeline(s({ position_ms: 5, duration_ms: 9, playing: true, updated_at_ms: 7 })))
      .toEqual({ positionMs: 5, durationMs: 9, playing: true, at: 7 });
  });
});
