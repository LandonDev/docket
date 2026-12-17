import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronRight } from "../../../chrome/icons";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { useRowKeys } from "../useRowKeys";
import { OVERFLOW_FADE_Y_EDGE, useOverflowEdges } from "../../../hooks/useOverflowEdges";
import { registry } from "../../../lib/connection";
import { linkMay } from "../../../lib/linkMay";
import { cn } from "../../../lib/cn";
import { Region } from "../../../components/bones";
import { useWorkOn } from "../../../lib/workSwitch";
import { threadWorkspace } from "../../identity";
import { awaySentence } from "@shared/hostState";
import { spansHosts } from "../../../lib/hostSpan";
import { Input } from "../../../components/ui/input";
import { ItemButton } from "../../../components/ui/item";
import { useLastSeen, useSeenFloor } from "../../../lib/sessionSeen";
import { provisional } from "../../navigation/host";
import { threadKey } from "../../navigation/routes";
import type { FramePorts, Store, ThreadRef } from "../../ports";
import type { ActivitySnapshot } from "../activity/activity";
import type { ResultsSnapshot } from "../results/entry";
import { scope, type Item, type ListSection } from "./scope";
import { PendingStatus } from "../PendingStatus";
import { ActivityLine, isOffline } from "./ActivityLine";
import { ThreadActions } from "../doors/ThreadActions";
import "./sidebar.css";

const PAGE_SIZE = 40;
const absent = () => undefined;
const noop = () => absent;
function useSnapshot<T>(store: Store<T> | null) {
  return useSyncExternalStore(store?.subscribe ?? noop, store?.getSnapshot ?? absent);
}

export function Sidebar({ ports }: { ports: FramePorts }) {
  const activity = useSnapshot(ports.activity) as ActivitySnapshot | undefined;
  const results = useSnapshot(ports.results) as ResultsSnapshot | undefined;
  const workOn = useWorkOn();
  const seen = useLastSeen();
  const floor = useSeenFloor();
  const route = ports.getRoute();
  const key = "workspaceKey" in route ? route.workspaceKey : undefined;
  if (!key) return null;
  if (!activity) return (
    <aside className="local-activity p-4" aria-label="Workspace activity">
      <Region loading label="Loading threads" snap bones={
        <div className="grid gap-2">
          <span className="font-semibold">Running</span>
          <span className="local-title">Thread title</span>
          <span className="local-details">Current step</span>
        </div>
      }>{null}</Region>
    </aside>
  );
  const view = scope(key, ports.identity, activity, results, seen, floor, workOn);
  return (
    <List
      key={view.key}
      groups={view.groups}
      ports={ports}
      activity={activity}
      selected={route.kind === "thread" ? threadKey(route.thread) : undefined}
    />
  );
}

function List({
  groups,
  activity,
  ports,
  selected,
}: {
  groups: NonNullable<ReturnType<typeof scope>>["groups"];
  activity: ActivitySnapshot;
  ports: FramePorts;
  selected?: string;
}) {
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const [limits, setLimits] = useState<Partial<Record<ListSection, number>>>({});
  const focusNext = useRef<Element | null>(null);
  useLayoutEffect(() => {
    focusNext.current?.nextElementSibling?.querySelector<HTMLElement>(".local-thread")?.focus();
    focusNext.current = null;
  }, [limits]);
  const toggle = (key: string) => setFolds((old) => ({ ...old, [key]: !old[key] }));
  const container = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(typeof ResizeObserver === "undefined");
  useEffect(() => {
    if (!container.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) =>
      setVisible(entry.contentRect.width > 0 && entry.contentRect.height > 0),
    );
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const edges = useOverflowEdges<HTMLDivElement>("y", { content: true });
  const keys = useRowKeys(container, "button:not(.local-section)", "section");
  const hosts = new Map(activity.hosts.map((host) => [host.host, host]));
  // Include folded batches and later pages before applying the title filter.
  const listHosts = new Set<string>();
  function collect(item: Item) {
    listHosts.add(item.row.ref.host);
    for (const child of item.pending) listHosts.add(child.ref.host);
    item.children.forEach(collect);
  }
  for (const roots of groups.values()) roots.forEach(collect);
  const showHost = spansHosts([...listHosts].map(id => ports.identity.wireHost(id)));
  const listed = activity.hosts.filter(host => listHosts.has(host.host));
  const offline = listed.length === listHosts.size && listed.every(isOffline) ? awaySentence(listed) : null;
  const refs: ThreadRef[] = [];
  const sections = [];
  function line(item: Item, section: ListSection): React.ReactNode {
    const { ref } = item.row;
    const key = threadKey(ref);
    const owner = threadWorkspace(ports.identity, item.row);
    const env = hosts.get(ref.host)?.environmentId;
    if (!provisional(ref.host)) refs.push(ref);
    return (
      <div key={key}>
        <ActivityLine
          item={item}
          rename={env && registry.holds(env) && linkMay(env, "session.rename") ? ports.rail?.onRenameSession : undefined}
          section={section}
          host={hosts.get(ref.host)}
          showHost={showHost}
          current={key === selected}
          open={(thread, anchor) => {
            if (owner) ports.navigate({ version: 2, kind: "thread", thread, workspaceKey: owner, anchor });
            else ports.openThread(thread, anchor);
          }}
          expanded={!!folds[key]}
          toggle={() => toggle(key)}
        />
        {folds[key] && (
          <div className="local-children" data-children="">
            {item.children.map((child) => line(child, section))}
            {item.pending.map((c) => (
              <ItemButton key={threadKey(c.ref)} className="local-toggle" onClick={() => ports.openThread(c.ref)}>
                <span className="truncate">{c.title}</span>
                <PendingStatus status={c.status} />
              </ItemButton>
            ))}
          </div>
        )}
      </div>
    );
  }
  const searchable = query || [...groups.values()].some((items) => items.length > PAGE_SIZE);
  for (const [name, roots] of groups) {
    const items = term ? roots.filter(({ row }) => row.title.toLowerCase().includes(term)) : roots;
    const home = name === "Chats" ? "chats" : name === "Work Chats" ? "workChats" : null;
    if (!items.length && (!home || term)) continue;
    const limit = limits[name] ?? PAGE_SIZE;
    // Keep a deep selection visible without subscribing to every page above it.
    const current = selected && items.length > limit
      ? items.find((item, index) => index >= limit && threadKey(item.row.ref) === selected)
      : undefined;
    const hasMore = items.length > limit + (current ? 1 : 0);
    sections.push(
      <section key={name}>
        <ItemButton
          className="local-toggle local-section"
          aria-expanded={home ? undefined : !folds[name]}
          aria-label={home && !items.length ? "Open " + name : undefined}
          onClick={() => home ? ports.navigate({ version: 2, kind: "chats", workspaceKey: home }) : toggle(name)}
        >
          {items.length ? (
            <>
              <span className="font-semibold">{name}</span>
              <span className="text-muted-foreground">{term ? `${items.length} of ${roots.length}` : roots.length}</span>
            </>
          ) : (
            <span className="text-muted-foreground">{home === "workChats" ? "No Work chats" : "No chats"}</span>
          )}
          {!home && <ChevronRight className={cn(DISCLOSURE_CHEVRON, !folds[name] && "rotate-90")} />}
        </ItemButton>
        {!folds[name] && items.slice(0, limit).map((item) => line(item, name))}
        {!folds[name] && hasMore && (
          <ItemButton
            className="local-toggle"
            aria-label={`Show more threads in ${name}`}
            onClick={(event) => {
              focusNext.current = event.currentTarget.previousElementSibling;
              setLimits((prev) => ({ ...prev, [name]: limit + PAGE_SIZE }));
            }}
          >
            Show more threads
          </ItemButton>
        )}
        {!folds[name] && current && line(current, name)}
      </section>,
    );
  }
  const interest = ports.interest;
  const ids = JSON.stringify(visible ? refs : []);
  useEffect(() => interest(JSON.parse(ids)), [interest, ids]);
  return (
    <aside ref={container} data-chat-lists={groups.has("Chats") || undefined} className="local-activity" aria-label="Workspace activity">
      <ThreadActions rail={ports.rail}>
        <div ref={edges} {...keys} className={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto", OVERFLOW_FADE_Y_EDGE)}>
          <div className="p-2">
            {offline && <p className="p-2 text-xs text-muted-foreground">{offline}</p>}
            {searchable && (
              <Input
                className="mb-2"
                type="search"
                aria-label="Filter activity by title"
                placeholder="Filter"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setLimits({});
                }}
              />
            )}
            {sections.length ? sections : (
              <p className="p-2 text-muted-foreground">{term ? "No matching threads" : "No activity in this workspace"}</p>
            )}
          </div>
        </div>
      </ThreadActions>
    </aside>
  );
}
