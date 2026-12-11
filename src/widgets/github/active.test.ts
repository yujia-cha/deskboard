import { describe, expect, it } from "vitest";
import { ownRepos, unionRepos } from "./active";

describe("unionRepos", () => {
  it("여러 위젯의 목록을 순서대로 합치고 대소문자만 다른 것은 하나로", () => {
    expect(unionRepos([["a/x", "b/y"], ["B/Y", "c/z"], []])).toEqual(["a/x", "b/y", "c/z"]);
  });
  it("빈 목록·공백은 건너뛴다", () => {
    expect(unionRepos([])).toEqual([]);
    expect(unionRepos([["  ", ""], [" a/x "]])).toEqual(["a/x"]);
  });
});

describe("ownRepos", () => {
  const all = [{ repo: "a/x", n: 1 }, { repo: "B/Y", n: 2 }, { repo: "c/z", n: 3 }];
  it("자기 설정의 저장소만, 설정한 순서로 (대소문자 무시)", () => {
    expect(ownRepos(all, ["c/z", "b/y"]).map((r) => r.n)).toEqual([3, 2]);
  });
  it("결과에 없는 저장소(상한에 걸림)·빈 설정은 빠진다", () => {
    expect(ownRepos(all, ["d/w"])).toEqual([]);
    expect(ownRepos(all, [])).toEqual([]);
  });
});
