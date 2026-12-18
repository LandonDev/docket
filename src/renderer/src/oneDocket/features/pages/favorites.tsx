import { useEffect, useSyncExternalStore } from "react";
import { Star } from "../../../chrome/icons";
import { Tip, TruncateTip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { DAILY_VIEWS, rowOfView } from "../../../work/views/registry";
import { registry } from "../../../lib/connection";
import type { FramePorts } from "../../ports";
import { selected } from "./directory";
import { useDirectory } from "./useDirectory";
import { RepoChanges } from "./RepoChanges";
// Capture the previous window's stars before the store clears its cache.
import { takeStars } from "./legacy";
import { workspaceLayout } from "../layout";

type Choice = ReturnType<typeof useDirectory>["current"];

// The Pages slot stays mounted when the side column, and its pins, are folded.
export function usePageLayout({ identity }: FramePorts) {
  useEffect(() => {
    let stop: (() => void) | undefined;
    const unsubscribe = registry.onLink((link, event) => {
      if (link.environmentId !== registry.primaryEnvironmentId) return;
      stop?.();
      stop = undefined;
      if (event === "removed") return;
      const stars = link.environmentId === "local" && takeStars();
      if (stars) workspaceLayout.seed(stars);
      stop = workspaceLayout.start(link);
    });
    return () => { unsubscribe(); stop?.(); };
  }, []);
  useEffect(() => {
    if (identity.groups.size) workspaceLayout.moveKeys(identity.moves, identity.wireHost, identity.groups.keys());
  }, [identity]);
}

export function useFavorites(choice: Choice) {
  const layout = useSyncExternalStore(workspaceLayout.subscribe, workspaceLayout.getSnapshot);
  const key = choice?.key;
  const defaults = choice?.tab.job ? DAILY_VIEWS : ["changes"];
  const ids = key ? [...new Set(layout.favorites(key, defaults).map(rowOfView))] : [];
  function toggle(id: string) {
    if (!key || layout.follow) return;
    if (ids.includes(id)) workspaceLayout.unstar(key, id);
    else workspaceLayout.star(key, id);
  }
  return { ids, editable: !layout.follow, configured: !!key, toggle };
}

type Stars = ReturnType<typeof useFavorites>;
export function FavoriteStar({ stars, id, label }: { stars: Stars; id: string; label: string }) {
  if (!stars.configured) return null;
  const pinned = stars.ids.includes(id);
  const title = (pinned ? "Unpin " : "Pin ") + label;
  return (
    <Tip label={title}>
      <Button
        size="icon-sm"
        variant="ghost"
        className="page-pin text-muted-foreground aria-pressed:text-foreground"
        aria-label={title}
        aria-pressed={pinned}
        disabled={!stars.editable}
        onClick={() => stars.toggle(id)}
      >
        <Star className={pinned ? "fill-current" : undefined} />
      </Button>
    </Tip>
  );
}

export function Favorites({ ports }: { ports: FramePorts }) {
  const model = useDirectory(ports);
  const stars = useFavorites(model.current);
  const items = model.groups.flatMap((group) => group.items);
  const pinned = stars.ids.flatMap((id) => items.filter((item) => item.favorite === id));
  if (!model.current || !pinned.length) return null;
  return (
    <nav className="side-pins" aria-label="Pinned pages">
      {model.changes && <RepoChanges {...model.changes} />}
      {pinned.map((item) => (
        <Button
          key={item.id}
          variant="ghost"
          size="sm"
          className="one-choice"
          aria-current={selected(item, model.route) || undefined}
          onClick={() => model.open(item)}
        >
          <item.icon className="size-4" />
          <TruncateTip text={item.label}>
            <span className="truncate">{item.label}</span>
          </TruncateTip>
        </Button>
      ))}
    </nav>
  );
}
