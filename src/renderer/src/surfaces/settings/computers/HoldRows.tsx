import { SettingSwitch } from "../../../components/setting-switch";
import { BusyLabel, Button } from "../../../components/ui/button";
import { confirmAction } from "../../../chrome/ConfirmDialog";
import { registry } from "../../../lib/connection";
import { useHostFactsFeed } from "../../../lib/hostFacts";
import { useOwnEnvironmentId } from "../../../lib/hostMarks";
import { setHeldBack, useHeldBack } from "../../../lib/holdBack";
import { openHostThread } from "../../../lib/hostThreadOpen";
import { useLinkMay } from "../../../lib/linkMay";
import { moveOff, threadsOn, useMoveOff, type MoveOff } from "../../../lib/moveOff";
import { useSessionMetasWhere } from "../../../lib/tcserver/metaSelect";
import { shell } from "../../../stores/shell";
import type { Host } from "../parts/hostRpc";
import { SettingRow } from "../parts/SettingRow";
import { useSaved } from "../parts/useSaved";
import { ValueWords } from "../parts/ValueWords";

const count = (n: number): string => `${n} thread${n === 1 ? "" : "s"}`;

/** How the run stands: "Moved 3 of 12", then "9 moved, 3 stayed". */
export function moveOffWords(run: MoveOff): string {
  if (run.moving) return `Moved ${run.moved} of ${run.total}`;
  return run.stayed.length ? `${run.moved} moved, ${run.stayed.length} stayed` : `${run.moved} moved`;
}

/**
 * Taking a computer out of the pool (docs/agents/linux-workers.md "Taking one out"): whether new threads start there,
 * and while they do not, its threads moved to the computers with room. Whatever stays is named with why. Absent where
 * the computer that keeps his settings is older.
 */
export function HoldRows({ host, rows }: { host: Host; rows: "here" | "pc" }) {
  useHostFactsFeed();
  const linkId = host.environmentId;
  const id = useOwnEnvironmentId(linkId);
  const held = useHeldBack(id);
  const may = useLinkMay(registry.primary().environmentId, "hosts.set", { settings: null });
  const saved = useSaved();
  const run = useMoveOff(linkId);
  const here = useSessionMetasWhere((m) => m.environmentId === linkId && !m.parentId && !m.archived).length;
  if (!id || held === null) return null;
  const off = async (): Promise<void> => {
    const ok = await confirmAction({
      title: `Move ${count(threadsOn(linkId).length)} to other computers?`,
      body: "Each goes with its branch and unsaved work. A thread at work stays.",
      action: "Move",
    });
    if (ok) await moveOff(linkId);
  };
  return (
    <>
      <SettingRow id={`${rows}.takesNew`} saved={may ? saved : undefined}>
        {may ? <SettingSwitch label="Start new threads here" on={!held} onChange={(on) => saved.run(() => setHeldBack(id, !on))} /> : <ValueWords>{held ? "Off" : "On"}</ValueWords>}
      </SettingRow>
      {may && (held || run) ? (
        <SettingRow id={`${rows}.moveOff`} description={run ? moveOffWords(run) : count(here)}>
          <Button variant="secondary" size="sm" disabled={run?.moving || here === 0} onClick={() => void off()}>
            <BusyLabel busy={!!run?.moving} label="Move…" />
          </Button>
        </SettingRow>
      ) : null}
      {run && !run.moving && run.stayed.length ? (
        <ul data-stayed="" data-slot="page-row" className="m-0 flex list-none flex-col p-0 pb-2">
          {run.stayed.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => {
                  shell.closeSettings();
                  openHostThread(t.id, linkId);
                }}
                className="-mx-2 flex w-[calc(100%+1rem)] min-w-0 flex-col rounded-md px-2 py-1.5 text-start focus-ring hover:bg-hover-fill active:bg-foreground/12 active:transition-none"
              >
                <span className="max-w-full truncate text-[13px] leading-5">{t.title}</span>
                <span className="block text-xs leading-4 text-muted-foreground first-letter:uppercase">{t.why}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
