import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Dialog, DialogOption } from "../../components/Dialog";
import type { AddFlowProps } from "../types";
import type { FolderSettings } from "./Folder";
import { baseName, joinPreview } from "./paths";

type Mode = "new" | "link";

/**
 * 폴더 위젯을 놓은 직후 — 어떤 폴더를 볼지 고른다.
 *
 * - **새 폴더 만들기**(기본): 사용자가 아는 곳(`문서\Deskboard\<이름>`)에 진짜 폴더를 만든다.
 *   예전처럼 `%APPDATA%` 아래에 숨겨 만들면 탐색기에서 찾을 수 없다.
 * - **기존 폴더 연결**: 폴더 선택 창.
 *
 * 어느 쪽이든 `source: "link"` + `dir` 로 저장한다 — 옛 버전도 그대로 열린다.
 * 취소하면 위젯 추가 자체가 없던 일이 된다.
 */
export function FolderAddFlow({ settings, done, cancel }: AddFlowProps<FolderSettings>) {
  const [mode, setMode] = useState<Mode>("new");
  const [name, setName] = useState(settings.name && settings.name !== "새 폴더" ? settings.name : "새 폴더");
  const [defaultParent, setDefaultParent] = useState<string | null>(null);
  const [parent, setParent] = useState<string | null>(null);
  const [linked, setLinked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<string>("folder_default_parent").then(setDefaultParent).catch((e) => setError(String(e)));
  }, []);

  const where = parent ?? defaultParent;

  const pickDir = async (title: string) => {
    const picked = await openDialog({ directory: true, multiple: false, title });
    return typeof picked === "string" ? picked : null;
  };
  const changeParent = async () => {
    const p = await pickDir("새 폴더를 만들 위치");
    if (p) { setParent(p); setError(null); }
  };
  const chooseLink = async () => {
    setMode("link");
    const p = await pickDir("연결할 폴더");
    if (p) { setLinked(p); setError(null); }
  };

  const submit = async () => {
    setError(null);
    if (mode === "link") {
      if (!linked) { chooseLink(); return; }
      done({ source: "link", dir: linked, name: baseName(linked) || "폴더" });
      return;
    }
    setBusy(true);
    try {
      // parent 가 null 이면 백엔드가 기본 위치를 쓰고, 없으면 만든다.
      const dir = await invoke<string>("folder_create", { parent, name });
      done({ source: "link", dir, name: baseName(dir) });
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  const canSubmit = !busy && (mode === "link" ? !!linked : !!name.trim() && !!where);
  return (
    <Dialog
      title="폴더 위젯 만들기"
      description="위젯에 끌어다 놓은 파일은 이 폴더로 들어갑니다. 위젯을 지워도 폴더는 남아요."
      onClose={cancel}
      initialFocus="#folder-new-name"
      width={400}
      actions={<>
        <button type="button" onClick={cancel} disabled={busy}>취소</button>
        <button type="button" className="primary" onClick={submit} disabled={!canSubmit}>
          {mode === "new" ? "만들기" : "연결"}
        </button>
      </>}
    >
      <DialogOption selected={mode === "new"} onSelect={() => setMode("new")} title="새 폴더 만들기"
        detail="탐색기에서 바로 찾을 수 있는 곳에 만들어요">
        <label className="folder-flow-label" htmlFor="folder-new-name">이름</label>
        <input id="folder-new-name" type="text" value={name} maxLength={100}
          onChange={(e) => { setName(e.target.value); setError(null); }}
          onKeyDown={(e) => { if (e.key === "Enter" && canSubmit) submit(); }} />
        <span className="folder-flow-label">만들 위치</span>
        <div className="folder-flow-path" title={where ? joinPreview(where, name) : undefined}>
          {where ? joinPreview(where, name) : "위치를 찾는 중…"}
        </div>
        <span className="folder-flow-hint">같은 이름이 있으면 뒤에 (2) 를 붙여 새로 만듭니다.</span>
        <button type="button" className="btn folder-flow-change" onClick={changeParent} disabled={busy}>위치 바꾸기</button>
      </DialogOption>
      <DialogOption selected={mode === "link"} onSelect={() => (linked ? setMode("link") : chooseLink())} title="기존 폴더 연결"
        detail="다운로드·프로젝트 폴더 등 — 고르면 폴더 선택 창이 열려요">
        {linked ? (
          <>
            <div className="folder-flow-path" title={linked}>{linked}</div>
            <span className="folder-flow-hint">여기서 지우면 원본이 지워집니다.</span>
            <button type="button" className="btn folder-flow-change" onClick={chooseLink}>다른 폴더 고르기</button>
          </>
        ) : (
          <button type="button" className="btn folder-flow-change" onClick={chooseLink}>폴더 고르기</button>
        )}
      </DialogOption>
      {error && <div className="folder-flow-error" role="alert">{error}</div>}
    </Dialog>
  );
}
