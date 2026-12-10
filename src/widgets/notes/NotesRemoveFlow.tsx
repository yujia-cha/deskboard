import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { documentDir, join } from "@tauri-apps/api/path";
import { save } from "@tauri-apps/plugin-dialog";
import { Dialog, DialogOption } from "../../components/Dialog";
import { useSettings } from "../../core/settings";
import { TOAST_TTL, amendToast } from "../../core/toast";
import type { RemoveFlowProps } from "../types";
import { afterUndoWindow, exportFileName, toMarkdown } from "./archive";
import type { Note, NotesSettings } from "./Notes";

type Choice = "archive" | "export" | "delete";

/** 토스트가 사라진 뒤 조금 더 기다린다 — 마지막 순간의 "되돌리기" 와 겨루지 않게. */
const FINALIZE_AFTER = TOAST_TTL + 500;

/**
 * 메모 위젯을 지우기 전 단계 — 목록을 어떻게 할지 고른다.
 *
 * - **보관하고 삭제**(기본): 지우는 순간 보관함으로 옮긴다. "되돌리기" 로 같은 위젯이 돌아오면
 *   위젯이 자기 보관본을 되찾는다(`notes_reclaim`).
 * - **.md 로 내보내고 삭제** / **그냥 삭제**: 목록은 되돌리기 기회가 지난 뒤에 지운다
 *   (`afterUndoWindow`) — 먼저 지우면 되돌렸을 때 빈 위젯이 돌아온다.
 * - 빈 목록이면 묻지 않고 지운다 (되돌리기는 그대로 뜬다).
 */
export function NotesRemoveFlow({ instanceId, settings, confirm, cancel }: RemoveFlowProps<NotesSettings>) {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [choice, setChoice] = useState<Choice>("archive");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = settings.title?.trim() || "메모";

  useEffect(() => {
    invoke<Note[]>("notes_list", { instanceId })
      .then(setNotes)
      .catch((e) => { setError(String(e)); setNotes([]); });
  }, [instanceId]);

  useEffect(() => {
    if (notes && notes.length === 0 && !error) confirm();
  }, [notes, error, confirm]);

  const purgeLater = () =>
    afterUndoWindow(
      () => useSettings.getState().instances.some((i) => i.id === instanceId),
      () => { invoke("notes_purge", { instanceId }).catch(console.warn); },
      FINALIZE_AFTER,
    );

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (choice === "archive") {
        await invoke("notes_archive", { instanceId, title });
      } else if (choice === "export") {
        const path = await save({
          title: "메모 내보내기",
          defaultPath: await join(await documentDir(), exportFileName(title)),
          filters: [{ name: "Markdown", extensions: ["md"] }],
        });
        // 저장 창을 닫았다 — 지우지 않고 다이얼로그로 돌아온다.
        if (!path) { setBusy(false); return; }
        await invoke("notes_export_md", { path, content: toMarkdown(title, notes ?? []) });
        purgeLater();
      } else {
        purgeLater();
      }
      confirm();
      if (choice === "archive") amendToast(() => `'${title}' 메모를 보관함에 넣었어요`);
      if (choice === "export") amendToast(() => `'${title}' 메모를 내보내고 지웠어요`);
    } catch (e) {
      // 보관·내보내기에 실패하면 지우지 않는다 — 목록을 잃을 수 있는 쪽으로 넘어가지 않는다.
      setError(String(e));
      setBusy(false);
    }
  };

  if (!notes || notes.length === 0) return null;
  const open = notes.filter((n) => !n.done).length;
  return (
    <Dialog
      title={`'${title}' 메모를 지울까요?`}
      description={`할 일 ${notes.length}개가 있습니다${open < notes.length ? ` (끝난 일 ${notes.length - open}개 포함)` : ""}.`}
      onClose={cancel}
      initialFocus=".dialog-option.on .dialog-option-head"
      actions={<>
        <button type="button" onClick={cancel} disabled={busy}>취소</button>
        <button type="button" className="primary" onClick={run} disabled={busy}>
          {choice === "export" ? "내보내고 삭제" : "삭제"}
        </button>
      </>}
    >
      <DialogOption selected={choice === "archive"} onSelect={() => setChoice("archive")}
        title="보관하고 삭제 (추천)" detail="다음에 메모 위젯을 만들 때 불러올 수 있어요" />
      <DialogOption selected={choice === "export"} onSelect={() => setChoice("export")}
        title=".md 파일로 내보내고 삭제" detail={`저장 위치를 고릅니다 · 기본 문서\\${exportFileName(title)}`} />
      <DialogOption selected={choice === "delete"} onSelect={() => setChoice("delete")}
        title="그냥 삭제" detail="5초 안에 되돌릴 수 있어요" />
      {error && <div className="notes-error" role="alert">{error}</div>}
    </Dialog>
  );
}
