import type { Server, ServerGroup, ServersState } from "@shared/contract-servers";
import { confirmAction } from "../../chrome/confirmQueue";
import { CircleAlert, Columns2, Copy, ExternalLink, Folder, FolderOpen, Globe, Key, ListChecks, Plug, Plus, Settings, Terminal, Trash2 } from "../../chrome/icons";
import type { MenuRow } from "../../chrome/menuRows";
import { copyText } from "../../lib/clipboard";
import { servers } from "../../lib/servers";
import { mayPopOut } from "../../lib/serverWindows";
import { GRID_MAX } from "./layout";
import { isBuilt } from "./parts";
import { addressOf, placed, renumber } from "./rows";
import { count, failed } from "./say";
import { leftRunning, page, pageStore } from "./tabs";
import { fullName, hisWebs, openWebFromMenu, webName } from "./webs";

/** Everything he can do to a server, to several he picked, and to a group: the same rows wherever the menu opens. */

const grid = (n: number, label: string, icon?: typeof Columns2): MenuRow => ({
  kind: "item",
  id: "grid",
  label,
  ...(icon ? { icon } : {}),
  ...(n > GRID_MAX ? { disabled: true, reason: `At most ${GRID_MAX} fit in one tab` } : n < 1 ? { disabled: true } : {}),
});
const moveTo = (state: ServersState, picked: readonly Server[]): MenuRow => ({
  kind: "sub",
  id: "move",
  label: "Move to",
  icon: Folder,
  items: [
    ...state.groups.map((g): MenuRow => ({ kind: "item", id: `move:${g.id}`, label: g.name, disabled: picked.every((s) => s.groupId === g.id) })),
    ...(picked.some((s) => s.groupId) ? [{ kind: "item", id: "move:", label: "No group" } satisfies MenuRow] : []),
    ...(state.groups.length ? [{ kind: "sep" } satisfies MenuRow] : []),
    { kind: "item", id: "move-new", label: "New group…", icon: Plus },
  ],
});

export function serverRows(state: ServersState, ids: readonly string[]): MenuRow[] {
  const picked = state.servers.filter((s) => ids.includes(s.id));
  if (!picked.length) return [];
  if (picked.length > 1)
    return [
      grid(picked.length, `Open ${picked.length} in a grid`, Columns2),
      { kind: "sep" },
      moveTo(state, picked),
      { kind: "sep" },
      { kind: "item", id: "remove", label: `Delete ${picked.length}…`, icon: Trash2, danger: true },
    ];
  const [server] = picked;
  const left = leftRunning(state, pageStore.getState().layout, server!.id);
  const webs = hisWebs(state, server!.id);
  const ports = (icon?: typeof Globe): MenuRow => ({ kind: "item", id: "web", label: "Open a port…", ...(icon ? { icon } : {}) });
  const link = state.live.find((l) => l.serverId === server!.id)?.state;
  return [
    { kind: "item", id: "new", label: "New terminal", icon: Terminal },
    ...(server!.facts?.tmux ? [{ kind: "item", id: "tmux", label: "New terminal in tmux", icon: Terminal } satisfies MenuRow] : []),
    ...(state.servers.some((s) => s.id !== server!.id && s.reachFrom === server!.reachFrom) ? [{ kind: "item", id: "lend", label: "New terminal with access to…", icon: Key } satisfies MenuRow] : []),
    ...(!mayPopOut() ? [] : [{ kind: "item", id: "pop", label: "Open in a new window", icon: ExternalLink } satisfies MenuRow]),
    ...(isBuilt("files") ? [{ kind: "item", id: "files", label: "Files", icon: FolderOpen } satisfies MenuRow] : []),
    webs.length ? { kind: "sub", id: "webs", label: "Web apps", icon: Globe, items: [...webs.map((w): MenuRow => ({ kind: "item", id: `web:${w.id}`, label: webs.some((o) => o !== w && webName(o) === webName(w)) ? fullName(w) : webName(w) })), { kind: "sep" }, ports()] } : ports(Globe),
    ...(left.length ? [{ kind: "sub", id: "running", label: "Still running", icon: Terminal, items: left.map((t): MenuRow => ({ kind: "item", id: `terminal:${t.id}`, label: t.title })) } satisfies MenuRow] : []),
    { kind: "sep" },
    { kind: "item", id: "copy", label: "Copy address", icon: Copy },
    moveTo(state, picked),
    ...(state.hostKeys.some((k) => k.serverId === server!.id && k.changed) ? [{ kind: "item", id: "identity", label: "Compare its new key…", icon: CircleAlert } satisfies MenuRow] : []),
    { kind: "item", id: "settings", label: "Settings…", icon: Settings },
    ...(isBuilt("record") ? [{ kind: "item", id: "record", label: "Record", icon: ListChecks } satisfies MenuRow] : []),
    ...(link === "ready" || link === "connecting" ? [{ kind: "item", id: "disconnect", label: "Disconnect", icon: Plug } satisfies MenuRow] : []),
    { kind: "sep" },
    { kind: "item", id: "remove", label: "Delete…", icon: Trash2, danger: true },
  ];
}

export function pickServer(state: ServersState, ids: readonly string[], pick: string): void {
  const picked = state.servers.filter((s) => ids.includes(s.id));
  const [first] = picked;
  if (!first) return;
  if (pick === "grid") return page.grid(picked.map((s) => s.id));
  if (pick === "new") return page.newTerminal(first.id);
  if (pick === "tmux") return page.newTerminal(first.id, undefined, undefined, true);
  if (pick === "lend") return page.ask({ is: "lend", serverId: first.id });
  if (pick === "pop") return page.popNew(first.id);
  if (pick === "files") return page.files(first.id);
  if (pick === "web") return page.ask({ is: "web", serverId: first.id });
  if (pick.startsWith("web:")) {
    const web = state.web.find((w) => w.id === pick.slice(4));
    return web && void openWebFromMenu({ state, call: servers.call }, web);
  }
  if (pick === "record") return page.record(first.id);
  if (pick === "settings") return page.ask({ is: "settings", serverId: first.id });
  if (pick === "identity") return page.ask({ is: "identity", serverId: first.id });
  if (pick === "copy") return void copyText(addressOf(first)).catch(failed("Couldn't copy the address"));
  if (pick === "move-new") return page.ask({ is: "group", groupId: null, serverIds: picked.map((s) => s.id) });
  if (pick === "disconnect") return void disconnect(state, first);
  if (pick === "remove") return void remove(state, picked);
  if (pick.startsWith("terminal:")) return page.showTerminal(pick.slice(9));
  if (pick.startsWith("move:")) return move(picked, pick.slice(5) || null);
}

/** What ends with a server's connection, for a question asked first; "" when nothing is open on it. */
const openOn = (state: ServersState, ids: readonly string[]): number => state.terminals.filter((t) => t.state === "open" && ids.includes(t.serverId)).length;

async function disconnect(state: ServersState, server: Server): Promise<void> {
  const open = openOn(state, [server.id]);
  const run = async (): Promise<void> => void (await servers.call("servers.disconnect", { id: server.id }));
  if (!open) return void run().catch(failed(`Couldn't disconnect ${server.name}`));
  await confirmAction({ title: `Disconnect ${server.name}?`, body: `${count(open, "open terminal")} on it, and what runs there, will end.`, action: "Disconnect", danger: true, run });
}

export async function remove(state: ServersState, picked: readonly Server[]): Promise<boolean> {
  const open = openOn(state, picked.map((s) => s.id));
  const [one] = picked;
  const it = picked.length === 1;
  const links = state.pairs.some((p) => picked.some((s) => s.id === p.fromId || s.id === p.toId));
  return confirmAction({
    title: it ? `Delete ${one!.name}?` : `Delete ${picked.length} servers?`,
    body: `Docket forgets ${it ? "it and its saved login" : "them and their saved logins"}. ${links ? `Links to and from ${it ? "it" : "them"} come off both servers.` : `${it ? "The server itself does" : "The servers themselves do"} not change.`}${open ? ` ${count(open, "open terminal")} will end.` : ""}`,
    action: "Delete",
    danger: true,
    run: async () => {
      for (const s of picked) await servers.call("servers.remove", { id: s.id });
    },
  });
}

/** Into a group, at its end. */
export function move(picked: readonly Server[], groupId: string | null): void {
  const all = servers.now()?.servers ?? [];
  let next = Math.max(-1, ...all.map((s) => s.position)) + 1;
  void Promise.all(picked.filter((s) => s.groupId !== groupId).map((s) => servers.call("servers.save", { id: s.id, patch: { groupId, position: next++ } }))).catch(failed("Couldn't move it"));
}
/** Dropped before or after another server, into that one's group. */
export function moveBeside(state: ServersState, id: string, at: Server, after: boolean): void {
  const inGroup = state.servers.filter((s) => s.groupId === at.groupId || s.id === id).sort((a, b) => a.position - b.position);
  const order = placed(inGroup.filter((s) => s.groupId === at.groupId).map((s) => s.id), id, at.id, after);
  const moved = state.servers.find((s) => s.id === id)!;
  const patches = renumber(inGroup, order).map((r) => ({ id: r.id, patch: { position: r.position, ...(r.id === id ? { groupId: at.groupId } : {}) } }));
  if (moved.groupId !== at.groupId && !patches.some((p) => p.id === id)) patches.push({ id, patch: { position: moved.position, groupId: at.groupId } });
  void Promise.all(patches.map((p) => servers.call("servers.save", p))).catch(failed("Couldn't move it"));
}
export function moveGroup(state: ServersState, id: string, at: string, after: boolean): void {
  const groups = [...state.groups].sort((a, b) => a.position - b.position);
  void Promise.all(renumber(groups, placed(groups.map((g) => g.id), id, at, after)).map((r) => servers.call("servers.group.save", r))).catch(failed("Couldn't move the group"));
}

export function groupMenuRows(group: ServerGroup | null, size: number): MenuRow[] {
  return [
    grid(size, "Open all in a grid"),
    { kind: "item", id: "add", label: "Add servers…" },
    ...(group
      ? ([
          { kind: "item", id: "access", label: "What agents may do…" },
          { kind: "sep" },
          { kind: "item", id: "rename", label: "Rename…" },
          { kind: "item", id: "remove", label: "Delete group…", danger: true },
        ] satisfies MenuRow[])
      : []),
  ];
}
export function pickGroup(group: ServerGroup | null, ids: readonly string[], pick: string): void {
  if (pick === "grid") return page.grid(ids, group?.name);
  if (pick === "add") return page.ask({ is: "add", groupId: group?.id ?? null });
  if (!group) return;
  if (pick === "access") return page.ask({ is: "access", groupId: group.id });
  if (pick === "rename") return page.ask({ is: "group", groupId: group.id });
  if (pick === "remove")
    return void confirmAction({
      title: `Delete the group ${group.name}?`,
      body: ids.length ? `${ids.length === 1 ? "Its server stays" : `Its ${ids.length} servers stay`}, in no group.` : undefined,
      action: "Delete group",
      danger: true,
      run: async () => void (await servers.call("servers.group.remove", { id: group.id })),
    });
}
