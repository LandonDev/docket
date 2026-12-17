import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronRight, PanelLeft } from "../../../chrome/icons";
import { DISCLOSURE_CHEVRON } from "../../../components/ui/disclosure";
import { cn } from "../../../lib/cn";
import { ItemButton } from "../../../components/ui/item";
import { useLastSeen, useSeenFloor } from "../../../lib/sessionSeen";
import { provisional } from "../../navigation/native";
import { threadKey } from "../../navigation/routes";
import type { FramePorts, Store, ThreadRef } from "../../ports";
import type { ActivitySnapshot } from "../activity/activity";
import type { ResultsSnapshot } from "../results/entry";
import { scope, type Item, type Section } from "./scope";
import { ActivityLine, statusWord } from "./ActivityLine";
import "./sidebar.css";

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
          current={key === selected}
          open={ports.openThread}
          expanded={!!folds[key]}
          toggle={() => toggle(key)}
        />
        {folds[key] && (
          <div className="local-children border-l border-border">
            {item.children.map((child) => line(child, section))}
            {item.pending.map((c) => (
              <ItemButton key={threadKey(c.ref)} className="local-toggle" onClick={() => ports.openThread(c.ref)}>
                <span className="truncate">{c.title}</span>
                <span>{statusWord(c.status)}</span>
              </ItemButton>
            ))}
          </div>
        )}
      </div>
    );
  }
  for (const [name, items] of groups) {
    if (!items.length) continue;
    sections.push(
      <section key={name}>
        <ItemButton className="local-toggle" aria-expanded={!folds[name]} onClick={() => toggle(name)}>
          <span className="font-semibold">{name}</span>
          <span className="text-muted-foreground">{items.length}</span>
          <ChevronRight className={cn(DISCLOSURE_CHEVRON, !folds[name] && "rotate-90")} />
        </ItemButton>
        {!folds[name] && items.map((item) => line(item, name))}
      </section>,
    );
  }
  const interest = ports.interest;
  const ids = JSON.stringify(!native && visible ? refs : []);
  useEffect(() => interest(JSON.parse(ids)), [interest, ids]);
  return (
    <aside ref={container} className="local-activity" data-native={native || undefined} aria-label="Workspace activity">
      {!native && (
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-2">
          {sections.length ? sections : <p className="p-2 text-muted-foreground">No activity in this workspace</p>}
        </div>
      )}
      <ItemButton
        className="local-toggle"
        onClick={() => setNative(!native)}
        aria-label={native ? "Show activity" : "Show native sidebar"}
      >
        <PanelLeft />
        {!native && "Sidebar"}
      </ItemButton>
    </aside>
  );
}
