import type { WorkspaceIcon } from "../../../lib/tcserver/types";

/**
 * A repo's image from whichever of his computers knows it. Read the copies
 * in order from the cache and name at most one to ask next: the first copy
 * in reach that has not answered. A copy that answered with no image passes
 * the question on, so a computer without the checkout still shows the image
 * and a repo with no image costs one ask per copy, once.
 */
export function projectIcon(
  copies: readonly { id: string }[],
  icons: ReadonlyMap<string, WorkspaceIcon>,
  reachable: (id: string) => boolean,
): { icon?: WorkspaceIcon; ask?: string } {
  let host: WorkspaceIcon | undefined;
  const seen = new Set<string>();
  for (const { id } of copies) {
    if (seen.has(id)) continue;
    seen.add(id);
    const got = icons.get(id);
    if (got?.dataUrl) return { icon: got };
    if (got) host ??= got.host ? got : undefined;
    else if (reachable(id)) return { icon: host, ask: id };
  }
  return { icon: host };
}
