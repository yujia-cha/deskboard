import { describe, expect, it } from "vitest";
import { samePlace, validPlace } from "./match";

describe("samePlace", () => {
  it("같은 좌표만 같다 — 다른 도시의 날씨를 받지 않는다", () => {
    expect(samePlace({ lat: 37.566, lon: 126.978 }, { lat: 37.566, lon: 126.978 })).toBe(true);
    expect(samePlace({ lat: 37.566, lon: 126.978 }, { lat: 35.18, lon: 129.075 })).toBe(false);
  });
  it("아주 작은 부동소수 차이는 같다고 본다 (경계)", () => {
    expect(samePlace({ lat: 0.1 + 0.2, lon: 1 }, { lat: 0.3, lon: 1 })).toBe(true);
    expect(samePlace({ lat: 37.5, lon: 127 }, { lat: 37.50001, lon: 127 })).toBe(false);
  });
});

describe("validPlace", () => {
  it("숫자 문자열도 받는다", () => {
    expect(validPlace("37.5", "127")).toEqual({ lat: 37.5, lon: 127 });
  });
  it("(0,0)·숫자 아님·범위 밖은 없음", () => {
    expect(validPlace(0, 0)).toBeNull();
    expect(validPlace("abc", 1)).toBeNull();
    expect(validPlace(undefined, undefined)).toBeNull();
    expect(validPlace(90.0001, 0)).toBeNull();
    expect(validPlace(0, -180.5)).toBeNull();
  });
  it("경계값 ±90 / ±180 과 한쪽만 0 은 유효", () => {
    expect(validPlace(90, 180)).toEqual({ lat: 90, lon: 180 });
    expect(validPlace(-90, -180)).toEqual({ lat: -90, lon: -180 });
    expect(validPlace(0, 127)).toEqual({ lat: 0, lon: 127 });
  });
});
