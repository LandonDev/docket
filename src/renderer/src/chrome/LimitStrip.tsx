import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { isAccountProvider, routedProviderOf, type AccountProvider } from "@server/shared/accounts";
import { limitLinesOf, limitPressLabel, type LimitLine, type LimitPress } from "@server/shared/limitStrip";
import { HeldTip } from "../components/heldTip";
import { Tip } from "../components/tip";
import { BusyLabel, Button } from "../components/ui/button";
import { scopeOf, shortName } from "../lib/accountScope";
import { cn } from "../lib/cn";
import { useEnvironmentStatuses } from "../lib/connection";
import { degradedNow, useGraceEnd } from "../lib/connection/degraded";
import { registry } from "../lib/connection/registry";
import { limitHostOf, runLimitPress } from "../lib/limitPress";
import { limitHeldOf, sameHeld, setLimitShown, useStripSeat } from "../lib/limitShown";
import { useLinksMay } from "../lib/linkMayCore";
import { resetClock } from "../lib/resetClock";
import { continueSession, rerouteSession } from "../lib/tcserver/commands";
import { useSessionMetasDerived } from "../lib/tcserver/metaSelect";
import type { SessionMeta } from "../lib/tcserver/types";
import { useSlowClock } from "../lib/turnClock";
import { useAccounts } from "../stores/accounts";
import { useWorkspaceCatalog } from "../lib/tcserver/workspaces";
import type { ProjectMeta, WorkspaceMeta } from "@server/shared/domain";
import { AccountsPopover } from "./AccountsPopover";
import { GOOGLE_SWITCH_COST } from "./GoogleAccountControl";
import { hostsHeld } from "./hostOffline";

/**
 * The limits strip (docs/agents/provider-traffic.md "The limits strip"):
 * under a provider's usage row in the rail's foot, one block per limit that
 * has stopped threads on any host. What is out and until when, how many
 * threads stopped, and the presses that fix it now: Resume all while the
 * model has room, Resume as Opus for the Fable threads it has none for.
 * Nothing is drawn while no thread is stopped. The words and the rule are
 * src/shared/limitStrip.ts, shared with a master's board.
 */

const PRESSES: readonly LimitPress[] = ["resume", "fallback"];

/** A clock time that wraps whole: "Thu 3:10 PM" never leaves "Thu" on the line above. */
export const unbroken = (words: string): string => words.replace(/\s/g, " ");

/** The provider whose usage row a stopped thread sits under: the one its account comes from. */
const placeOf = (m: SessionMeta): AccountProvider => routedProviderOf(m.provider, m.model) ?? (isAccountProvider(m.provider) ? m.provider : "claude");

export function LimitStrip({
  provider,
  shows,
  end,
}: {
  provider: AccountProvider;
  /** A line the place leaves out (one he closed there): it is not drawn and its reset is not named as shown. */
  shows?: (line: LimitLine) => boolean;
  /** A control of the place's own at a line's end. */
  end?: (line: LimitLine) => ReactNode;
}) {
  useStripSeat();
  // Each held thread with its root's pause: a root's push alone takes its threads off the presses.
  const held = useSessionMetasDerived(limitHeldOf, sameHeld);
  const now = useSlowClock(held.length > 0) || Date.now();
  const lines = useMemo(
    () => {
      const all = limitLinesOf(held.filter((m) => placeOf(m) === provider), (at) => unbroken(resetClock(at, now)), now);
      return shows ? all.filter(shows) : all;
    },
    [held, provider, now, shows],
  );
  const resets = useMemo(() => (lines.length === 0 ? null : lines.flatMap((line) => (line.resetsAt === null ? [] : [line.resetsAt]))), [lines]);
  useEffect(() => {
    setLimitShown(provider, resets);
    return () => setLimitShown(provider, null);
  }, [provider, resets]);
  if (lines.length === 0) return null;
  // Two limits of one provider are two groups: 16px between them, a block's own 12px and this 4px.
  return (
    <div className="flex flex-col gap-1">
      {lines.map((line) => (
        <LiveLine key={line.key} line={line} metas={held} end={end?.(line)} />
      ))}
    </div>
  );
}

/** A press as the view draws it: how many threads it reaches from here, and why it is held when no host of theirs answers. */
export type OfferedPress = { press: LimitPress; ids: readonly string[]; held: string | null };

function LiveLine({ line, metas, end }: { line: LimitLine; metas: readonly SessionMeta[]; end?: ReactNode }) {
  const may = useLinksMay();
  // A link that opens, drops or leaves its grace draws the presses again: the reads below are of the registry, so the
  // memo names what moves them.
  const statuses = useEnvironmentStatuses();
  const graceEnded = useGraceEnd(useMemo(() => [...new Set(line.ids.map(limitHostOf))], [line.ids]));
  const offered = useMemo(() => {
    // Read again when a dropped link's 1.5 s grace runs out, which no status says.
    void graceEnded;
    return PRESSES.flatMap((press): OfferedPress[] => {
      // A press reaches only the hosts this window's key may operate; the others' threads are left to a computer that can.
      const allowed = line.presses[press].filter((id) => may(limitHostOf(id), "session.batch"));
      if (allowed.length === 0) return [];
      // And only the hosts that answer now. With none of them up the press is held, and says whose link it waits for.
      const away = (host: string): boolean => !!registry.environment(host) && !!degradedNow(host, statuses.get(host));
      const up = allowed.filter((id) => !away(limitHostOf(id)));
      return [up.length > 0 ? { press, ids: up, held: null } : { press, ids: allowed, held: hostsHeld([...new Set(allowed.map(limitHostOf))]) }];
    });
  }, [line, may, statuses, graceEnded]);
  const [busy, setBusy] = useState<LimitPress | null>(null);
  const press = (which: LimitPress): void => {
    const ids = offered.find((o) => o.press === which)?.ids;
    if (busy || !ids) return;
    setBusy(which);
    // The batch answers every thread and never throws: its toast says what failed.
    void runLimitPress(which, ids).then(
      () => setBusy(null),
      () => setBusy(null),
    );
  };
  const pick = useGooglePick(line, offered.length === 0, metas, may, statuses, graceEnded);
  return <LimitLineView line={line} presses={offered} busy={busy} onPress={press} pick={pick} end={end} />;
}

/** The words for a failure come with Work's error table, which the rail's first paint leaves out (entryGraph.test.ts);
 *  outside the hook, since the React Compiler refuses an import(). */
function sayMoveFailed(failed: unknown[], total: number, to: string): void {
  void import("../lib/errorLine").then(({ errorLine }) => {
    if (failed.length === total) toast.error(errorLine(failed[0]));
    else toast.warning(`${total - failed.length} of ${total} moved to ${to}`, { description: errorLine(failed[0]) });
  });
}

/**
 * An Antigravity line's pick (docs/agents/antigravity.md "Holding and switching"): nothing
 * moves a thread off its Google account by itself, so while the threads'
 * computer holds another signed-in Google account, he picks one here. Each
 * unpinned thread moves to it and goes on; a pinned one keeps its account
 * and waits for the reset. Threads on several computers have no one list
 * to pick from, so none is offered.
 */
function useGooglePick(
  line: LimitLine,
  first: boolean,
  metas: readonly SessionMeta[],
  may: ReturnType<typeof useLinksMay>,
  statuses: ReturnType<typeof useEnvironmentStatuses>,
  graceEnded: unknown,
): ReactNode {
  const hosts = new Set(line.ids.map(limitHostOf));
  const host = line.provider === "antigravity" && hosts.size === 1 ? [...hosts][0] : "";
  const accounts = useAccounts(host).snapshot.providers.antigravity;
  const { projects, workspaces } = useWorkspaceCatalog();
  // The threads a switch may move: never a pinned one, nor one of a tree he paused; the rest of the count waits.
  const ids = useMemo(() => switchIdsOf(line.ids, metas, projects, workspaces), [line.ids, metas, projects, workspaces]);
  // With the threads' host not answering, the press is held and says why (read again when the link's grace ends).
  const held = useMemo(() => {
    void statuses;
    void graceEnded;
    return host ? hostsHeld([host]) : null;
  }, [host, statuses, graceEnded]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const now = useSlowClock(open) || Date.now();
  if (!host || !accounts || !accounts.profiles.some((p) => !line.accounts.includes(p.name))) return null;
  // No press where none would act: no thread may move, or this window's key may not move them.
  // (A switch reroutes, then continues: both need operate; the table names the continue.)
  if (ids.length === 0 || !may(host, "session.continue")) return null;
  const variant = first ? "secondary" : "ghost";
  const look = first ? undefined : "hover:bg-chrome-hover-ghost";
  if (held) {
    return (
      <HeldTip held={held} className="flex-col">
        <Button variant={variant} size="xs" className={look} disabled data-press="google">
          Switch account
        </Button>
      </HeldTip>
    );
  }
  const pick = (name: string): void => {
    setOpen(false);
    if (line.accounts.includes(name)) return;
    setBusy(true);
    const profile = accounts.profiles.find((p) => p.name === name);
    void Promise.allSettled(ids.map((id) => rerouteSession(id, name).then(() => continueSession(id)))).then((results) => {
      setBusy(false);
      const failed = results.flatMap((r) => (r.status === "rejected" ? [r.reason as unknown] : []));
      const to = profile ? shortName(profile) : name;
      if (failed.length === 0) toast.success(`Moved to ${to}`);
      else sayMoveFailed(failed, results.length, to);
    });
  };
  return (
    <AccountsPopover
      open={open}
      onOpenChange={setOpen}
      provider="antigravity"
      accounts={accounts}
      scope={null}
      now={now}
      onPick={pick}
      hint={GOOGLE_SWITCH_COST}
      trigger={
        <Button variant={variant} size="xs" className={look} disabled={busy} aria-busy={busy || undefined} data-press="google">
          <BusyLabel busy={busy} label="Switch account" />
        </Button>
      }
    />
  );
}

/** The stopped threads a Switch account may move to another Google account: not one under a project's or
 *  workspace's pin (it keeps its account and waits for the reset), nor one of a tree he paused (his Resume's). */
export function switchIdsOf(
  ids: readonly string[],
  metas: readonly SessionMeta[],
  projects: readonly ProjectMeta[],
  workspaces: readonly WorkspaceMeta[],
): string[] {
  const byId = new Map(metas.map((m) => [m.id, m]));
  return ids.filter((id) => {
    const m = byId.get(id);
    return !!m && m.treeHasPaused !== true && !scopeOf(m, projects, workspaces)?.inherited;
  });
}

/** "On a@x.com", "On a@x.com and b@x.com", "On a@x.com, b@x.com and 3 more". */
export function accountsWords(accounts: readonly string[]): string {
  if (accounts.length <= 2) return `On ${accounts.join(" and ")}`;
  return `On ${accounts.slice(0, 2).join(", ")} and ${accounts.length - 2} more`;
}

/**
 * One limit's block: the title on Item's title line (it may wrap, never
 * cut: it breaks before "until", and the time stays whole), the count
 * under it, amber only while a thread waits for him and a press here would
 * move it, then the presses one under the other at the block's width,
 * whatever the rail's. The first press offered is the raised one. A press
 * that reaches fewer threads than the count says how many. Hovering the
 * words names the accounts.
 */
export function LimitLineView({
  line,
  presses,
  busy = null,
  onPress,
  pick = null,
  end = null,
}: {
  line: Pick<LimitLine, "key" | "title" | "detail" | "needsHim" | "accounts" | "ids">;
  /** The presses drawn, in order; none is a block of words alone. */
  presses: readonly OfferedPress[];
  busy?: LimitPress | null;
  onPress: (press: LimitPress) => void;
  /** An Antigravity line's Switch account, after the presses. */
  pick?: ReactNode;
  /** The place's own control, last in the block. */
  end?: ReactNode;
}) {
  return (
    <div role="group" aria-label={line.title} aria-live="polite" data-limit={line.key} className="flex flex-col px-3 pt-1 pb-2">
      <Tip label={accountsWords(line.accounts)} side="right" disabled={line.accounts.length === 0}>
        <div className="flex flex-col">
          <span className="text-[13px] leading-5 font-medium text-pretty text-foreground" data-limit-title>
            {line.title}
          </span>
          <span className={cn("text-xs leading-4", line.needsHim && presses.length > 0 ? "text-warning" : "text-muted-foreground")} data-limit-detail>
            {line.detail}
          </span>
        </div>
      </Tip>
      {presses.length > 0 || pick ? (
        <div className="mt-2 flex flex-col gap-1">
          {presses.map(({ press, ids, held }, index) => (
            <HeldTip key={press} held={held} className="flex-col">
              <Button
                variant={index === 0 ? "secondary" : "ghost"}
                size="xs"
                // The second press is a ghost on the chrome: the rail rows' own hover step, as the usage row above it.
                className={index === 0 ? undefined : "hover:bg-chrome-hover-ghost"}
                disabled={busy !== null || !!held}
                aria-busy={busy === press || undefined}
                onClick={() => onPress(press)}
                data-press={press}
              >
                <BusyLabel busy={busy === press} label={limitPressLabel(press, ids.length, line.ids.length)} />
              </Button>
            </HeldTip>
          ))}
          {pick}
        </div>
      ) : null}
      {end}
    </div>
  );
}
