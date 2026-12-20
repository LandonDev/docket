import { useEffect, useMemo, useSyncExternalStore } from "react";
import { needWords } from "@shared/mastersRules";
import { Button } from "../../../components/ui/button";
import { StatusMark } from "../../../components/ui/status";
import { Tip } from "../../../components/tip";
import { registry } from "../../../lib/connection";
import { masterFeed } from "../../../lib/masters";
import { useReducedMotion } from "../../../lib/motion";
import { useLastSeen, useSeenFloor } from "../../../lib/sessionSeen";
import { useProjects } from "../../../lib/tcserver/workspaces";
import { registerToastAnchor, subscribeToastAnchor, toastAnchor } from "../../../lib/toastAnchor";
import { useMinuteClock } from "../../../lib/turnClock";
import { useOutboxWaiting, useWorkHosts } from "../../../lib/workSwitch";
import { loadHost, useOutbox } from "../../../work/outbox/store";
import { inWorkspaceOrder, tabOrder } from "../../frame/rows";
import { threadsAtWork } from "../../identity";
import { threadKey } from "../../navigation/routes";
import type { FramePorts, Route, Store, ThreadRef } from "../../ports";
import type { ActivitySnapshot } from "../activity/activity";
import { FinishWords } from "../activity/progress";
import { FootMenu } from "../doors/FootMenu";
import { workspaceLayout } from "../layout";
import { masterNeeds, needing, running, sharedDataset, type Item } from "../overview/model";
import type { ResultsSnapshot } from "../results/entry";
import { AllChats } from "./AllChats";
import { LineAway } from "./Away";
import { firstNeed, lineMaster, masterProgress, spaceOf } from "./line";
import { LineUsage } from "./Usage";

const absent = () => undefined;
const noop = () => absent;
function useSnapshot<T>(store: Store<T> | null) {
  return useSyncExternalStore(store?.subscribe ?? noop, store?.getSnapshot ?? absent);
}
const OVERVIEW = { version: 2, kind: "overview" } as const;

/**
 * What the line says without a press, read from the stores Overview reads and through the same rules, so the two
 * never differ: the threads that need him (Overview's Needs you), the threads at work (the tabs' counts summed,
 * `threadsAtWork`) and a master the screen does not already show. Null until activity has arrived: no count is made up.
 */
function useLineFacts(ports: FramePorts, front: string | undefined, route: Route) {
  const activity = useSnapshot(ports.activity) as ActivitySnapshot | undefined;
  const results = useSnapshot(ports.results) as ResultsSnapshot | undefined;
  const projects = useProjects();
  const hosts = useWorkHosts();
  const held = useOutboxWaiting();
  const { waiting } = useOutbox();
  // A held send needs him: its rows come with the Outbox, read here as Overview reads it.
  useEffect(() => {
    if (!held) return;
    for (const env of hosts) if (registry.holds(env)) void loadHost(env);
  }, [hosts, !!held]);
  const seen = useLastSeen();
  const floor = useSeenFloor();
  const minute = useMinuteClock(true);
  const now = useMemo(() => minute || Date.now(), [minute]);
  const feed = useSyncExternalStore(masterFeed.subscribe, masterFeed.getSnapshot);
  const layout = useSyncExternalStore(workspaceLayout.subscribe, workspaceLayout.getSnapshot);
  const loaded = !!activity && (!!activity.revision || activity.rows.length > 0);
  const data = useMemo(
    () => (activity ? sharedDataset(activity, ports.identity, results, seen, floor, projects, waiting) : null),
    [activity, ports.identity, results, seen, floor, projects, waiting],
  );
  return useMemo(() => {
    if (!data || !loaded) return null;
    const spaces = inWorkspaceOrder(tabOrder(layout.order ?? [], data.spaces.map((space) => space.key)), data.spaces, (space) => space.key);
    const needs = needing(data.items, spaces, masterNeeds(feed, now), needWords);
    // What the screen already lists: every master on Overview; on a page with no side column, none; else the tab in
    // front's, which the side column draws.
    const tab = "workspaceKey" in route ? route.workspaceKey : undefined;
    const shown = route.kind === "overview" ? "all" : route.kind === "utility" ? null : tab ?? (front ? spaceOf(data.items, front) : null);
    const master = lineMaster(running(data.items, spaces), shown);
    return { needs, atWork: threadsAtWork(ports.identity, data.items), master, now };
  }, [data, loaded, layout.order, feed, now, front, route, ports.identity]);
}

// The line is the window's foot, so the toasts sit above it whenever nothing else seats them: Overview and the pages,
// and a draft with no composer yet. A pane or an approval that registers wins.
function holdToasts(el: HTMLElement | null) {
  if (!el) return;
  if (!toastAnchor()) return registerToastAnchor(el);
  let release: (() => void) | undefined;
  const stop = subscribeToastAnchor(() => {
    if (toastAnchor()) return;
    stop();
    release = registerToastAnchor(el);
  });
  return () => {
    stop();
    release?.();
  };
}

function Master({ item, now, open }: { item: Item; now: number; open: () => void }) {
  const { count, percent, finish } = masterProgress(item, now);
  const title = item.row.title || "Untitled thread";
  return (
    <Button variant="ghost" size="xs" className="one-master min-w-0 gap-2 px-2 font-normal" onClick={open}>
      <span className="truncate text-foreground">{title}</span>
      <span className="shrink-0 text-muted-foreground tabular-nums">{count}</span>
      {finish && <FinishWords finish={finish} percent={percent} className="inline-flex shrink-0 gap-2 text-muted-foreground tabular-nums" />}
    </Button>
  );
}

/**
 * One Docket's bottom bar: one line across the window, on every route. Its left says, with no press, what needs him,
 * what is at work and a master at work elsewhere with its progress and finish; its right holds the usage of the models at
 * work, Away and the thread's menu. Each fact is a press to where it is worked on.
 */
export function StatusLine({ ports }: { ports: FramePorts }) {
  const route = ports.getRoute();
  const thread = route.kind === "thread" ? route.thread : undefined;
  const front = thread ?? ports.openRef;
  const facts = useLineFacts(ports, front && threadKey(front), route);
  const still = useReducedMotion();
  const overview = route.kind === "overview";
  // The thread's menu stays where the side column's foot held it: on the routes that show a thread's list.
  const menu = ports.titleActions && !overview && route.kind !== "utility";
  const open = (ref: ThreadRef) => ports.openThread(ref);
  const need = facts && firstNeed(facts.needs);
  return (
    <footer ref={holdToasts} className="one-status col-span-full row-start-3" aria-label="Status">
      <div className="one-status-facts">
        {facts && need && (
          <Tip side="top" label="Open the first">
            <Button variant="ghost" size="xs" className="shrink-0 gap-1 px-2 font-normal" onClick={() => open(need)}>
              <StatusMark state="waiting" wordClassName="one-status-word" detail={<span className="text-foreground tabular-nums">{facts.needs.length}</span>} />
            </Button>
          </Tip>
        )}
        {facts && facts.atWork > 0 && (
          <Button
            variant="ghost"
            size="xs"
            className="shrink-0 gap-1 px-2 font-normal"
            aria-current={overview || undefined}
            onClick={() => (overview ? ports.back() : ports.navigate(OVERVIEW))}
          >
            <StatusMark state="working" still={still} wordClassName="one-status-word" detail={<span className="text-foreground tabular-nums">{facts.atWork}</span>} />
          </Button>
        )}
        {facts?.master && <Master item={facts.master} now={facts.now} open={() => open(facts.master!.row.ref)} />}
        {facts && !need && !facts.atWork && <span className="shrink-0 px-2 text-muted-foreground">Nothing running</span>}
      </div>
      <div className="one-status-tools">
        <LineUsage sessionId={thread?.sessionId} />
        <LineAway />
        {menu && <FootMenu actions={ports.titleActions!} />}
      </div>
      {thread && <AllChats ports={ports} />}
    </footer>
  );
}
