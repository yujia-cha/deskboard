import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AddFlowProps } from "../types";
import { ArchivePicker } from "./ArchivePicker";
import type { Archive } from "./archive";
import type { NotesSettings } from "./Notes";

/**
 * 새 메모 위젯을 놓은 직후 — 보관함에 목록이 있으면 불러올지 묻는다. 없으면 묻지 않고 끝낸다.
 * "새로 시작" 은 취소가 아니다: 위젯은 빈 목록으로 남는다.
 */
export function NotesAddFlow({ instanceId, done }: AddFlowProps<NotesSettings>) {
  const [archives, setArchives] = useState<Archive[] | null>(null);
  const reload = () => invoke<Archive[]>("notes_archives").then(setArchives).catch(() => setArchives([]));

  useEffect(() => { reload(); }, []);
  // 보관함이 비었으면(처음부터 또는 다 지워서) 물을 것이 없다.
  useEffect(() => { if (archives && archives.length === 0) done({}); }, [archives, done]);

  if (!archives || archives.length === 0) return null;
  return (
    <ArchivePicker
      instanceId={instanceId}
      archives={archives}
      closeLabel="새로 시작"
      onClose={() => done({})}
      onLoaded={(a) => done({ title: a.title })}
      onChanged={reload}
    />
  );
}
