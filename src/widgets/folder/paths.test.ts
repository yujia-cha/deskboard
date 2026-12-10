import { describe, expect, it } from "vitest";
import { baseName, joinPreview } from "./paths";

describe("baseName", () => {
  it("마지막 폴더 이름", () => {
    expect(baseName("C:\\Users\\me\\Documents\\Deskboard\\게임")).toBe("게임");
  });
  it("끝의 구분자와 섞인 / 도 받는다", () => {
    expect(baseName("C:/work/proj\\")).toBe("proj");
  });
  it("드라이브 루트는 그대로", () => {
    expect(baseName("D:\\")).toBe("D:");
  });
  it("빈 문자열은 빈 문자열", () => {
    expect(baseName("")).toBe("");
  });
});

describe("joinPreview", () => {
  it("부모\\이름", () => {
    expect(joinPreview("C:\\Docs\\Deskboard", "게임 바로가기")).toBe("C:\\Docs\\Deskboard\\게임 바로가기");
  });
  it("부모 끝의 구분자는 겹치지 않게", () => {
    expect(joinPreview("D:\\", "a")).toBe("D:\\a");
  });
  it("이름이 비면 부모만", () => {
    expect(joinPreview("C:\\Docs", "  ")).toBe("C:\\Docs");
  });
});
