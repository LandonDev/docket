import { useEffect, useState } from "react";
import { anyAway, decidedTotal, type AwayDecided } from "@server/shared/away";
import { AWAY_SPACE_HELD } from "@server/shared/awayKinds";
import { useStore } from "zustand";
import { AwayReviewDialog } from "../../chrome/AwayReviewDialog";
import { decidedThreadsOf, decisionsLabel } from "../../chrome/awayReturnModel";
import { PageRow, PageRowsSkeleton, PageSection } from "../../components/page";
import { SettingSwitch } from "../../components/setting-switch";
import { registry, useEnvironments } from "../../lib/connection";
import { useHostRead } from "../../lib/connection/hostRead";
import { useLinkMay } from "../../lib/linkMay";
import { computerInLine, useComputerName, useComputerNames } from "../../lib/settings/computerName";
import { andList } from "@shared/addons";
import type { AwaySnapshot } from "@shared/contract-away";
import { ManagedLine } from "./parts/ManagedLine";
import { thisDesktopInLine, thisDesktopName } from "../../lib/native";
import { dialogErrorWords } from "../../lib/dialogErrorWords";
import { isWebMode } from "../../lib/nativeWeb";
import { ReadFailure } from "./parts/ReadFailure";
import { awayRefusalWords, awayStore, awayViewOf, sendAway, startAway, useAway, type AwayAsk, type HostAway } from "../../lib/away";
import { useAwaySpaces } from "../../lib/awayPlace";
import { dayTime } from "../../lib/duration";
import { useWorkOn } from "../../lib/workSwitch";
import { SettingRow, SettingSection } from "./parts/SettingRow";
import { useSaved } from "./parts/useSaved";

/**
 * Settings → Away (docs/agents/away-from-computer.md): the foot's switch as a page, all workspaces at once; while
 * only some are away, the ones that are, each with its own switch to turn that one off (held while the host refuses
 * one workspace alone, `spacesHeld`); and the last stretch away with what was decided in it. One store (lib/away.ts: `away.get`, `away.set`), so the page and the foot never
 * disagree; a flip shows at once with its row's Saved, and a refusal puts it back with its reason on the row
 * (`flipAway`). The page never reads Off before this window's computer has said: it asks `away.get` itself, shows
 * the rows' bones until an answer, and on a failure the one line with Retry. A key that may not approve sees the
 * state as words.
 */
export function AwayPage({ onOpenSession }: { onOpenSession?: (sessionId: string) => void }) {
  const environmentId = registry.primaryEnvironmentId;
  const link = registry.linkOf(environmentId);
  const workOn = useWorkOn();
  const environments = useEnvironments();
  const spaces = useAwaySpaces();
  useEffect(() => startAway(), []);
  // The store says nothing of a read it could not make: the page's own read knows waiting from failed.
  const read = useHostRead<AwaySnapshot>(link, () => link.request<AwaySnapshot>("away.get", {}));
  const heard = useStore(awayStore, (s) => s["hosts"][environmentId] !== undefined);
  const stored = useAway();
  const answered = heard ? stored : read.value ? awayViewOf(read.value.state, stored, spaces, workOn, read.value.spacesHeld === true) : null;
  const may = useLinkMay(environmentId, "away.set", { enabled: true });
  const computer = useComputerName(environmentId);
  const saved = useSaved();
  if (!answered) {
    return read.error ? (
      <ReadFailure computer={environmentId} error={read.error} retry={read.retry} />
    ) : (
      <PageSection>
        <PageRowsSkeleton rows={1} control="switch" />
      </PageSection>
    );
  }
  const { all, at, away, held } = answered;
  // Away is mostly overnight: a start that was another day names its day ("On since Tue 10:12 PM"), as Ended does below.
  const since = all && at > 0 ? `On since ${dayTime(at)}` : undefined;
  // The page sends the flip itself, so a refusal's reason is the row's red line (the foot keeps the store's toast).
  const flip = (ask: AwayAsk) => saved.run(() => flipAway(ask, computer.own ? thisDesktopName() : computer.name));
  return (
    <>
      <PageSection description={environments.length > 1 ? <AwayScope /> : undefined}>
        <SettingRow id="away.all" description={since} saved={may ? saved : undefined}>
          {may ? <SettingSwitch label="All workspaces" on={all} onChange={(on) => flip({ all: on })} /> : <span className="text-xs text-muted-foreground">{all ? "On" : "Off"}</span>}
        </SettingRow>
        {may ? null : <ManagedLine computer={computer.name} />}
      </PageSection>
      {away.length && !all ? (
        <SettingSection of="away.spaces">
          {away.map((space) => (
            <PageRow key={space.key} title={space.label} data-away-space={space.key}>
              {may ? <SettingSwitch label={`Away in ${space.label}`} on disabled={held} onChange={() => flip({ space: { key: space.key, on: false } })} /> : <span className="text-xs text-muted-foreground">On</span>}
            </PageRow>
          ))}
        </SettingSection>
      ) : null}
      <LastTimeAway onOpenSession={onOpenSession} />
    </>
  );
}

/**
 * One flip of Away from the page, as the foot's `setAway` (lib/away.ts) makes it: the same send, shown at once. Unlike
 * `setAway` it rejects on a refusal, with the host's reason, and leaves no toast: the row says it.
 */
export async function flipAway(ask: AwayAsk, computer = "This Mac"): Promise<void> {
  try {
    await sendAway(ask);
  } catch (err) {
    // One workspace alone behind an older computer is said as the host says it; any other refusal in a person's words
    // ("This computer's key may not do that on the box."), never its raw text.
    const held = awayRefusalWords(err);
    throw new Error(held === AWAY_SPACE_HELD ? held : dialogErrorWords(err, computer) || "This did not save.");
  }
}

/** Which computers Away holds for, by their names: every linked computer keeps the same switches, and one out of
 *  reach takes a change when it is back. */
function AwayScope() {
  const environments = useEnvironments();
  const names = useComputerNames();
  const ids = [registry.primaryEnvironmentId, ...environments.map((environment) => environment.id).filter((id) => id !== registry.primaryEnvironmentId && id !== "local")];
  // This window's own computer is "this Mac" in a desktop window, by its name at /ui.
  const said = [...new Set(ids.map((id) => (id === registry.primaryEnvironmentId && !isWebMode() ? thisDesktopInLine() : computerInLine(names(id)))))];
  // With one computer there is nothing to name: the page is about it alone.
  if (said.length < 2) return null;
  return <>{`The same on ${andList(said)}. One out of reach takes a change when it is back.`}</>;
}

/** The last stretch away, once it has ended: every computer's tally of it, as the return toast reads them. */
export function useLastTimeAway(): { endedAt: number; tallies: ReadonlyMap<string, AwayDecided> } | null {
  const computers: Readonly<Record<string, HostAway>> = useStore(awayStore, (s) => s["hosts"]);
  const own = computers[registry.primaryEnvironmentId];
  const ended = (computer: HostAway | undefined): computer is HostAway => !!computer && !anyAway(computer.state) && computer.decided.since > 0;
  if (!ended(own)) return null;
  const tallies = new Map(Object.entries(computers).flatMap(([id, computer]) => (ended(computer) ? [[id, computer.decided] as const] : [])));
  return { endedAt: own.state.at, tallies };
}

/** "Last time away": when it ended and how many decisions threads made for him, opening Back from Away's list. */
function LastTimeAway({ onOpenSession }: { onOpenSession?: (sessionId: string) => void }) {
  const last = useLastTimeAway();
  const [open, setOpen] = useState(false);
  if (!last) return null;
  const threads = decidedThreadsOf(last.tallies);
  const decisions = [...last.tallies.values()].reduce((sum, decided) => sum + decidedTotal(decided), 0);
  const line = `Ended ${dayTime(last.endedAt)}, ${decisions ? `${decisionsLabel(decisions)} made for you` : "no decisions made for you"}`;
  return (
    <PageSection>
      {threads.length ? (
        <SettingRow id="away.last" description={line} onOpen={() => setOpen(true)} openLabel="Last time away" />
      ) : (
        <SettingRow id="away.last" description={line} />
      )}
      {open ? (
        <AwayReviewDialog
          threads={threads}
          onOpen={(sessionId) => onOpenSession?.(sessionId)}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </PageSection>
  );
}
