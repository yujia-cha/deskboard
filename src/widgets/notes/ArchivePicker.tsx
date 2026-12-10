import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Dialog, DialogOption } from "../../components/Dialog";
import { archivedLabel, type Archive } from "./archive";

/**
 * 보관함에서 목록 하나를 골라 이 위젯으로 불러온다.
 * 새 메모 위젯을 추가할 때(`NotesAddFlow`)와 빈 위젯 안의 "보관함에서 불러오기" 가 함께 쓴다.
 *
 * 보관본 지우기는 되돌릴 수 없어 두 번 누르게 한다 (첫 번째 누름은 문구만 바꾼다).
 */
export function ArchivePicker({ instanceId, archives, onLoaded, onClose, closeLabel, onChanged }: {
  instanceId: string;
  archives: Archive[];
  /** 불러왔다 — 보관본의 이름을 넘긴다 (위젯 제목으로 쓸 수 있게). */
  onLoaded(a: Archive): void;
  onClose(): void;
  /** 닫기 버튼 글자 — 새 위젯에서는 "새로 시작", 위젯 안에서는 "닫기". */
  closeLabel: string;
  /** 보관본을 지웠다 — 목록을 다시 읽게. */
  onChanged(): void;
}) {
  const [picked, setPicked] = useState<string | null>(archives[0]?.id ?? null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 지운 뒤 선택이 사라졌으면 첫 것으로
  useEffect(() => {
    if (!archives.some((a) => a.id === picked)) setPicked(archives[0]?.id ?? null);
  }, [archives, picked]);
  useEffect(() => setConfirmDelete(false), [picked]);

  const chosen = archives.find((a) => a.id === picked) ?? null;

  const load = async () => {
    if (!chosen) return;
    setBusy(true);
    try {
      await invoke("notes_restore_archive", { archiveId: chosen.id, instanceId });
      onLoaded(chosen);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!chosen) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setBusy(true);
    try {
      await invoke("notes_delete_archive", { archiveId: chosen.id });
      onChanged();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  };

  return (
    <Dialog
      title="보관된 메모가 있어요"
      description="불러오면 보관함에서 빠지고 이 위젯의 목록이 됩니다."
      onClose={onClose}
      initialFocus=".dialog-option.on .dialog-option-head"
      actions={<>
        {chosen && (
          <button type="button" className="danger" onClick={remove} disabled={busy}>
            {confirmDelete ? "한 번 더 누르면 지워집니다" : "보관본 지우기"}
          </button>
        )}
        <span className="spacer" />
        <button type="button" onClick={onClose} disabled={busy}>{closeLabel}</button>
        <button type="button" className="primary" onClick={load} disabled={busy || !chosen}>불러오기</button>
      </>}
    >
      <div className="notes-archive-list">
        {archives.map((a) => (
          <DialogOption
            key={a.id}
            selected={a.id === picked}
            title={`${a.title} · ${a.count}개`}
            detail={[archivedLabel(a.archived_at), a.done ? `완료 ${a.done}개 포함` : ""].filter(Boolean).join(" · ")}
            onSelect={() => setPicked(a.id)}
          />
        ))}
      </div>
      {error && <div className="notes-error" role="alert">{error}</div>}
    </Dialog>
  );
}
