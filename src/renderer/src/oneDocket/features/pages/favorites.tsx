import { useEffect, useSyncExternalStore } from "react";
import { RowsMenu } from "../../../chrome/menuRows";
import { ChevronDown, Star } from "../../../chrome/icons";
import { Tip } from "../../../components/tip";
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

// The Pages slot stays mounted even when favorites yield their space.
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
    <div className="page-favorites" role="group" aria-label="Favorite pages">
      {model.changes && <RepoChanges {...model.changes} />}
      {pinned.slice(0, 4).map((item) => (
        <Tip label={item.label} key={item.id} side="bottom">
          <Button
            variant="ghost"
            size="sm"
            className="one-choice"
            aria-label={item.label}
            aria-current={selected(item, model.route) || undefined}
            onClick={() => model.open(item)}
          >
            <item.icon />
            <span className="one-name" data-label={item.label}>
              {item.label}
            </span>
          </Button>
        </Tip>
      ))}
      {pinned.length > 4 && (
        <RowsMenu
          label="More favorites"
          align="start"
          rows={pinned.slice(4).map(({ id, label, icon }) => ({ kind: "item", id, label, icon }))}
          trigger={
            <Button size="icon-sm" variant="ghost" aria-label="More favorites">
              <ChevronDown />
            </Button>
          }
          onPick={(id) => {
            const item = pinned.find((row) => row.id === id);
            if (item) model.open(item);
          }}
        />
      )}
    </div>
  );
}
