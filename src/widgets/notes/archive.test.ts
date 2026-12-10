import { describe, expect, it, vi } from "vitest";
import { afterUndoWindow, archivedLabel, exportFileName, toMarkdown } from "./archive";

describe("toMarkdown", () => {
  it("할 일은 [ ], 끝난 일은 [x] 로 순서대로 쓴다", () => {
    // Arrange
    const notes = [{ text: "우유", done: false }, { text: "달걀", done: true }];
    // Act
    const md = toMarkdown("장보기", notes);
    // Assert
    expect(md).toBe("# 장보기\n\n- [ ] 우유\n- [x] 달걀\n");
  });

  it("빈 목록은 제목만", () => {
    expect(toMarkdown("빈 목록", [])).toBe("# 빈 목록\n");
  });

  it("제목이 비면 '메모'", () => {
    expect(toMarkdown("   ", [{ text: "a", done: false }])).toBe("# 메모\n\n- [ ] a\n");
  });

  it("줄바꿈이 섞인 항목은 한 줄로 편다 — 목록이 깨지지 않게", () => {
    expect(toMarkdown("t", [{ text: "첫 줄\r\n  둘째 줄\n", done: false }])).toBe("# t\n\n- [ ] 첫 줄 둘째 줄\n");
  });

  it("마크다운 특수문자는 그대로 둔다", () => {
    expect(toMarkdown("t", [{ text: "**굵게** `code` #태그", done: true }])).toContain("- [x] **굵게** `code` #태그");
  });
});

describe("exportFileName", () => {
  it("목록 이름 + .md", () => {
    expect(exportFileName("장보기")).toBe("장보기.md");
  });

  it("Windows 가 못 받는 글자는 _ 로", () => {
    expect(exportFileName('a/b\\c:d*e?"f<g>h|i')).toBe("a_b_c_d_e__f_g_h_i.md");
  });

  it("끝의 점·공백은 지운다", () => {
    expect(exportFileName("끝. . ")).toBe("끝.md");
  });

  it("비었거나 예약어면 기본 이름", () => {
    expect(exportFileName("")).toBe("메모.md");
    expect(exportFileName("...")).toBe("메모.md");
    expect(exportFileName("CON")).toBe("메모.md");
    expect(exportFileName("com1")).toBe("메모.md");
    expect(exportFileName("COM10")).toBe("COM10.md");
  });

  it("80자에서 자른다", () => {
    expect(exportFileName("가".repeat(100))).toBe(`${"가".repeat(80)}.md`);
  });
});

describe("archivedLabel", () => {
  it("월·일로 보여 준다", () => {
    // 로컬 시간대와 무관하게: 정오 UTC 는 어느 시간대에서도 같은 날(±12h 안)
    expect(archivedLabel("2026-12-10T12:00:00.000Z")).toBe("12월 10일 보관");
  });

  it("읽지 못하는 날짜는 빈 문자열", () => {
    expect(archivedLabel("not a date")).toBe("");
  });
});

describe("afterUndoWindow", () => {
  it("되돌리기 기회가 지나도 위젯이 없으면 마무리한다", () => {
    // Arrange
    vi.useFakeTimers();
    const finalize = vi.fn();
    // Act
    afterUndoWindow(() => false, finalize, 5500);
    vi.advanceTimersByTime(5499);
    const early = finalize.mock.calls.length;
    vi.advanceTimersByTime(1);
    // Assert
    expect(early).toBe(0);
    expect(finalize).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("되돌렸으면(위젯이 돌아왔으면) 아무것도 하지 않는다", () => {
    vi.useFakeTimers();
    const finalize = vi.fn();
    afterUndoWindow(() => true, finalize, 10);
    vi.advanceTimersByTime(10);
    expect(finalize).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("돌아왔는지는 시간이 지난 **뒤에** 묻는다", () => {
    vi.useFakeTimers();
    let back = false;
    const finalize = vi.fn();
    afterUndoWindow(() => back, finalize, 10);
    back = true; // 토스트의 되돌리기를 눌렀다
    vi.advanceTimersByTime(10);
    expect(finalize).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
