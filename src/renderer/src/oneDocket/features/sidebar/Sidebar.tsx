import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronRight, PanelLeft } from "../../../chrome/icons";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { useRowKeys } from "../useRowKeys";
import { OVERFLOW_FADE_Y_EDGE, useOverflowEdges } from "../../../hooks/useOverflowEdges";
import { cn } from "../../../lib/cn";
import { Input } from "../../../components/ui/input";
import { ItemButton } from "../../../components/ui/item";
import { useLastSeen, useSeenFloor } from "../../../lib/sessionSeen";
import { provisional } from "../../navigation/native";
import { threadKey } from "../../navigation/routes";
import type { FramePorts, Store, ThreadRef } from "../../ports";
import type { ActivitySnapshot } from "../activity/activity";
import type { ResultsSnapshot } from "../results/entry";
import { scope, type Item, type Section } from "./scope";
import { PendingStatus } from "../PendingStatus";
import { ActivityLine } from "./ActivityLine";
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
  const catalog = useSnapshot(ports.catalog);
  const seen = useLastSeen();
  const floor = useSeenFloor();
  const route = ports.getRoute();
  const view = activity && scope(route, catalog, activity, results, seen, floor);
  if (!view || !activity) return null;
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
  const [native, setNative] = useState(false);
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const [limits, setLimits] = useState<Partial<Record<Section, number>>>({});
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
  const computers = new Set<string>();
  function collect(item: Item) {
    computers.add(item.row.ref.host);
    if (!folds[threadKey(item.row.ref)]) return;
    item.children.forEach(collect);
    item.pending.forEach(child => computers.add(child.ref.host));
  }
  for (const [name, items] of groups) if (!folds[name]) items.forEach(collect);
  const hosts = new Map(activity.hosts.map((host) => [host.host, host]));
  const refs: ThreadRef[] = [];
  const sections = [];
  function line(item: Item, section: Section): React.ReactNode {
    const { ref } = item.row;
    const key = threadKey(ref);
    if (!provisional(ref.host)) refs.push(ref);
    return (
      <div key={key}>
        <ActivityLine
          item={item}
          section={section}
          host={hosts.get(ref.host)}
          showHost={computers.size > 1}
          current={key === selected}
          open={ports.openThread}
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
    if (!items.length) continue;
    const limit = limits[name] ?? PAGE_SIZE;
    // Keep a deep selection visible without subscribing to every page above it.
    const current = selected && items.length > limit
      ? items.find((item, index) => index >= limit && threadKey(item.row.ref) === selected)
      : undefined;
    const hasMore = items.length > limit + (current ? 1 : 0);
    sections.push(
      <section key={name}>
        <ItemButton className="local-toggle local-section" aria-expanded={!folds[name]} onClick={() => toggle(name)}>
          <span className="font-semibold">{name}</span>
          <span className="text-muted-foreground">{term ? `${items.length} of ${roots.length}` : roots.length}</span>
          <ChevronRight className={cn(DISCLOSURE_CHEVRON, !folds[name] && "rotate-90")} />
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
  const ids = JSON.stringify(!native && visible ? refs : []);
  useEffect(() => interest(JSON.parse(ids)), [interest, ids]);
  return (
    <aside ref={container} className="local-activity" data-native={native || undefined} aria-label="Workspace activity">
      {!native && (
        <div ref={edges} {...keys} className={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto", OVERFLOW_FADE_Y_EDGE)}>
          <div className="p-2">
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
      )}
      <ItemButton
        className="local-toggle local-foot"
        onClick={() => setNative(!native)}
        aria-label={native ? "Show activity" : "Show native sidebar"}
      >
        <PanelLeft />
        {!native && "Sidebar"}
      </ItemButton>
    </aside>
  );
}
