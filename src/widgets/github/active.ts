import { useEffect } from "react";
import { invokeInOrder } from "../../core/ipc";

/**
 * GitHub 위젯이 여럿이어도 백엔드는 폴링 하나·저장소 목록 하나만 안다.
 * 예전에는 위젯마다 자기 목록으로 덮어써 마지막 위젯이 이기고, 하나를 지우면 `active:false`
 * 로 남은 위젯까지 멈췄다. 그래서 여기서 위젯별 목록을 모아 **합친 목록**을 보내고,
 * 각 위젯은 받은 결과에서 자기 저장소만 그린다(`ownRepos`).
 * (백엔드 상한 8개는 합친 목록에 걸린다.)
 */
const wanted = new Map<symbol, string[]>();

/** 여러 목록을 순서를 지켜 합친다 — 대소문자만 다른 것은 하나로 (GitHub 는 대소문자를 가리지 않는다). */
export function unionRepos(lists: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of lists.flat()) {
    const k = r.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(r.trim());
  }
  return out;
}

/** 받은 저장소 줄 중 이 위젯이 설정한 것만, 설정한 순서대로. */
export function ownRepos<T extends { repo: string }>(all: T[], mine: string[]): T[] {
  const by = new Map(all.map((r) => [r.repo.toLowerCase(), r]));
  return mine.map((m) => by.get(m.trim().toLowerCase())).filter((r): r is T => !!r);
}

const send = () =>
  invokeInOrder("github_set_active", () => ({ active: wanted.size > 0, repos: unionRepos([...wanted.values()]) }));

/** 이 위젯이 떠 있는 동안 백엔드 폴링을 켜 두고 저장소 목록에 자기 것을 더한다. */
export function useGithubActive(repos: string[]) {
  const key = repos.join(",");
  useEffect(() => {
    const id = Symbol("github-widget");
    wanted.set(id, key ? key.split(",") : []);
    send();
    return () => { wanted.delete(id); send(); };
  }, [key]);
}
