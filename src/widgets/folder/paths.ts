/** 경로 조각 — Windows 경로를 다룬다 (구분자는 `\`, 사용자가 `/` 를 섞어도 받는다). */

/** 마지막 조각 (폴더 이름). 끝의 구분자는 무시한다. 드라이브 루트(`D:\`)는 그대로. */
export function baseName(path: string): string {
  const trimmed = path.trim().replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || path.trim();
}

/** 화면에 보여 줄 "만들어질 경로" — 부모와 이름을 `\` 로 잇는다. 이름이 비면 부모만. */
export function joinPreview(parent: string, name: string): string {
  const p = parent.replace(/[\\/]+$/, "");
  const n = name.trim();
  return n ? `${p}\\${n}` : p;
}
