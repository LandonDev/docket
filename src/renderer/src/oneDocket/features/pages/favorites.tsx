import { useState, useSyncExternalStore } from "react";
import { RowsMenu } from "../../../chrome/menuRows";
import { ChevronDown, Star } from "../../../chrome/icons";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { DAILY_VIEWS, rowOfView } from "../../../work/views/registry";
import { record } from "../../navigation/routes";
import type { FramePorts } from "../../ports";
import { changes, selected } from "./directory";
import { useDirectory, useSnapshot } from "./useDirectory";

type Choice = ReturnType<typeof useDirectory>["current"];
type Change = { type: "workspace.update"; key: readonly string[]; patch: { favorites: string[] } };
type Edit = { change: Change; revision: number; operation: string; label: string; add: boolean; id: string };
type Attempt = { edit: Edit; result: "saving" | "offline" | "conflict" | "refused" | number };
const idle = () => () => {};

// FramePorts allows the sync entry to be missing or from an older host.
// Only a confirmed, revision-matched shared workspace can be changed.
export function preferences(snapshot: unknown, key: readonly string[] | undefined, work: boolean) {
  const defaults = work ? [...DAILY_VIEWS] : ["changes"];
  if (
    !record(snapshot) ||
    snapshot.version !== 1 ||
    !Number.isSafeInteger(snapshot.revision) ||
    Number(snapshot.revision) < 1 ||
    !Array.isArray(snapshot.workspaces) ||
    key?.[0] !== "workspace" ||
    !key[1]
  ) {
    return { ids: defaults, revision: null };
  }
  const rows = snapshot.workspaces.filter((row) => record(row) && JSON.stringify(row.key) === JSON.stringify(key));
  const row = rows[0];
  if (rows.length !== 1 || !record(row) || row.archived) return { ids: defaults, revision: null };
  const ids = row.favorites ?? defaults;
  if (!Array.isArray(ids) || ids.length > 32 || !ids.every((id) => typeof id === "string") || new Set(ids).size !== ids.length) {
    return { ids: defaults, revision: null };
  }
  return { ids: ids as string[], revision: Number(snapshot.revision) };
}

export function useFavorites(ports: FramePorts, choice: Choice, work: boolean) {
  const store = ports.catalogSync;
  const snapshot = useSnapshot(store);
  const catalog = useSnapshot(ports.catalog);
  const status = useSyncExternalStore(store ? (listener) => store.subscribe(listener) : idle, () =>
    store && "getStatus" in store && typeof store.getStatus === "function" ? (store.getStatus() as unknown) : null,
  );
  const key = choice?.row?.key;
  const { ids, revision } = preferences(snapshot, key, work);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const local = attempt && JSON.stringify(attempt.edit.change.key) === JSON.stringify(key) ? attempt : null;
  const confirmed = local && typeof local.result === "number" && revision !== null && local.result <= revision;
  const pending = confirmed ? null : local;
  const enabled =
    !!store &&
    revision !== null &&
    revision === catalog?.revision &&
    record(status) &&
    status.state === "ready" &&
    (!status.pending || !!status.error) &&
    attempt?.result !== "saving";
  const editable = enabled && !pending;
  async function save(edit: Edit) {
    if (!store || !enabled || store.getSnapshot() !== snapshot) return;
    setAttempt({ edit, result: "saving" });
    const answer = await store.apply(edit.change, edit.revision, edit.operation).catch(() => null);
    const result =
      record(answer) && answer.ok === true && Number.isSafeInteger(answer.revision)
        ? Number(answer.revision)
        : record(answer) && answer.reason === "conflict"
          ? "conflict"
          : !answer || (record(answer) && answer.reason === "offline")
            ? "offline"
            : "refused";
    setAttempt({ edit, result });
  }
  function toggle(id: string, label: string) {
    if (!key || !editable || revision === null) return;
    const add = !ids.some((value) => rowOfView(value) === id);
    const favorites = add ? [...ids, id] : ids.filter((value) => rowOfView(value) !== id);
    void save({
      change: { type: "workspace.update", key, patch: { favorites } },
      operation: crypto.randomUUID(),
      revision,
      label,
      add,
      id,
    });
  }
  return {
    ids: [...new Set(ids.map(rowOfView))],
    editable,
    enabled,
    pending,
    toggle,
    configured: revision !== null,
    dismiss: () => setAttempt(null),
    retry: () => pending && void save(pending.edit),
  };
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
        onClick={() => stars.toggle(id, label)}
      >
        <Star className={pinned ? "fill-current" : undefined} />
      </Button>
    </Tip>
  );
}

export function SaveStatus({ stars }: { stars: Stars }) {
  if (!stars.configured) return null;
  const { pending } = stars;
  if (!pending && stars.editable) return null;
  const retry = pending?.result === "offline";
  const failed = pending && typeof pending.result === "string" && pending.result !== "saving";
  const change = pending && (pending.edit.add ? "Pin " : "Unpin ") + pending.edit.label;
  const matched = pending && stars.ids.includes(pending.edit.id) === pending.edit.add;
  return (
    <div role="status" className="flex items-center gap-1 text-[13px] text-muted-foreground">
      <span className="flex-1">
        {!pending
          ? "Waiting for workspace sync."
          : !failed
            ? typeof pending.result === "number"
              ? "Waiting for the saved favorites to sync."
              : "Saving favorites…"
            : pending.result === "conflict"
              ? matched
                ? "This change is already in your favorites."
                : "Favorites changed elsewhere. Check the stars and choose again."
              : retry
                ? "Couldn’t confirm “" + change + "”."
                : "Couldn’t save “" + change + "”."}
      </span>
      {retry && (
        <Button variant="ghost" size="sm" disabled={!stars.enabled} onClick={stars.retry}>
          Retry
        </Button>
      )}
      {failed && (
        <Button variant="ghost" size="sm" onClick={stars.dismiss}>
          Dismiss
        </Button>
      )}
    </div>
  );
}

export function Favorites({ ports }: { ports: FramePorts }) {
  const model = useDirectory(ports);
  const stars = useFavorites(ports, model.current, !!model.job);
  const items = model.groups.flatMap((group) => group.items);
  const holdChanges = model.current?.w.git && !model.job && !items.includes(changes);
  if (holdChanges) items.push(changes);
  const pinned = stars.ids.flatMap((id) => items.filter((item) => item.favorite === id));
  if (!model.current || !pinned.length) return null;
  return (
    <div className="page-favorites" role="group" aria-label="Favorite pages">
      {pinned.slice(0, 4).map((item) => (
        <Tip label={item.label} key={item.id} side="bottom">
          <Button
            variant="ghost"
            size="sm"
            className="one-choice"
            disabled={item === changes && holdChanges}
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
