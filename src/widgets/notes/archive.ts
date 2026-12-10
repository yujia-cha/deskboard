import type { Note } from "./Notes";

/** 백엔드 `providers/notes/store.rs::Archive` 와 같은 모양. */
export interface Archive {
  id: string;
  title: string;
  /** UTC, RFC 3339 */
  archived_at: string;
  count: number;
  done: number;
}

/**
 * 목록을 Markdown 할 일 목록으로 바꾼다 (`- [ ] 할 일` / `- [x] 끝난 일`).
 * 메모는 한 줄이지만 붙여 넣은 줄바꿈이 섞여 있으면 목록이 깨지므로 공백으로 편다.
 */
export function toMarkdown(title: string, notes: Pick<Note, "text" | "done">[]): string {
  const head = `# ${oneLine(title) || "메모"}`;
  if (notes.length === 0) return `${head}\n`;
  const lines = notes.map((n) => `- [${n.done ? "x" : " "}] ${oneLine(n.text)}`);
  return `${head}\n\n${lines.join("\n")}\n`;
}

const oneLine = (s: string) => s.replace(/\s*[\r\n]+\s*/g, " ").trim();

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * 내보낼 파일 이름. 목록 이름을 쓰되 Windows 가 못 받는 글자는 `_` 로 바꾼다.
 * 비거나 예약어(CON 등)가 되면 기본 이름을 쓴다.
 */
export function exportFileName(title: string): string {
  let base = oneLine(title)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/, "")
    .slice(0, 80)
    .trim();
  if (!base || RESERVED.test(base)) base = "메모";
  return `${base}.md`;
}

/** "12월 10일 보관". 날짜를 읽지 못하면 빈 문자열 — 목록이 깨지지 않게. */
export function archivedLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getMonth() + 1}월 ${d.getDate()}일 보관`;
}

/**
 * 지운 위젯이 되돌리기 기회(토스트) 안에 돌아오지 않으면 `finalize` 를 부른다.
 *
 * "그냥 삭제"·"내보내고 삭제" 는 목록을 **바로 지우지 않는다** — 되돌리기는 같은 id 의 위젯을
 * 되살리는 것이라, 먼저 지워 버리면 빈 위젯이 돌아온다. 토스트가 사라진 뒤에도 위젯이 없을 때만
 * 지운다. (그 사이 앱을 끄면 목록은 어느 위젯에도 속하지 않은 채 남는다 — 지금까지와 같다.)
 */
export function afterUndoWindow(
  isBack: () => boolean,
  finalize: () => void,
  ms: number,
  schedule: (fn: () => void, ms: number) => unknown = setTimeout,
): void {
  schedule(() => { if (!isBack()) finalize(); }, ms);
}
