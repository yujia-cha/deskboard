import { useEffect } from "react";
import { amendToast } from "../../core/toast";
import type { RemoveFlowProps } from "../types";
import type { FolderSettings } from "./Folder";

/**
 * 폴더 위젯은 지울 때 물을 것이 없다 — 폴더와 파일은 그대로 남는다. 다만 그 사실을
 * 알려 준다: "위젯을 지웠다" 만 보면 파일까지 지워졌다고 오해하기 쉽다.
 * 그래서 바로 지우고(되돌리기 토스트 그대로) 토스트 문구에 한 줄을 더한다.
 */
export function FolderRemoveFlow({ settings, confirm }: RemoveFlowProps<FolderSettings>) {
  useEffect(() => {
    confirm();
    const where = settings.source === "link" && settings.dir ? ` (${settings.dir})` : "";
    amendToast((m) => `${m} · 폴더와 파일은 그대로 남아요${where}`);
    // 처음 한 번만 — confirm 은 그릴 때마다 새 함수다.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
