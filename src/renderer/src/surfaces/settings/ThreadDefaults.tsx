import { useRef, useState } from "react";
import { balanceOn, inOrder, type HostSettings, type HostsState } from "@shared/hostOrder";
import { PlanSettingsEditor } from "../../chrome/PlanSettingsFields";
import { ThreadDefaultsEditor } from "../../chrome/ThreadDefaultsDialog";
import { registry } from "../../lib/connection";
import { usePlanSettingsError } from "../../lib/tcserver/plans";
import { useThreadDefaultsError } from "../../lib/tcserver/workspaces";
import { useLinkMay } from "../../lib/linkMay";
import { useComputerName, useComputerNames } from "../../lib/settings/computerName";
import { useHostRead } from "../../lib/connection/hostRead";
import { homeNote } from "../../lib/settingsHome";
import { ChoiceSelect } from "../../components/choice-select";
import { SettingSwitch } from "../../components/setting-switch";
import { SettingRow, SettingSection } from "./parts/SettingRow";
import { useSaved } from "./parts/useSaved";
import { ValueWords } from "./parts/ValueWords";
import { ComputerOrderDialog } from "./ComputerOrderDialog";
import { ManagedLine } from "./parts/ManagedLine";
import { usePageHome } from "../../lib/settings/pageHome";
import { ReportToSection } from "./ReportTo";
import { WaysSection } from "./Ways";

/**
 * New threads: what every new thread starts with, what a finished plan's build does, the master that takes
 * Report to Docket (its pick rides the same set), and the order of computers with where releases run. One set on the box. Two reads
 * feed it, both of this window's computer; when both fail the page says so once, under Start with (`ReadFailure`),
 * its Retry asks both, and Builds from plans draws nothing, not even its heading.
 */
export function ThreadDefaultsPage() {
  const environmentId = registry.primary().environmentId;
  const defaults = useThreadDefaultsError(environmentId, null);
  const plans = usePlanSettingsError(environmentId, null);
  const both = defaults !== null && plans !== null;
  // A key that may read but not change either set sees words, and once on the page who can change them.
  const mayDefaults = useLinkMay(environmentId, "defaults.set", { workspaceId: null, defaults: null });
  const mayPlans = useLinkMay(environmentId, "plans.set", { projectId: null, settings: null });
  const computer = useComputerName(environmentId);
  // Who can change the set: the computer that keeps it (the box, when the page says so), else this one.
  const home = usePageHome("defaults");
  return (
    <>
      {/* Said first, above the first section, so the values below read as kept elsewhere. */}
      {mayDefaults && mayPlans ? null : <ManagedLine computer={home?.name ?? computer.name} />}
      <ThreadDefaultsEditor workspaceId={null} />
      <PlanSettingsEditor quiet={both} />
      <ReportToSection environmentId={environmentId} />
      <WaysSection />
      <ComputersSection />
    </>
  );
}

/** The Releases run on value for no Mac named: the giver, else the Mac the publishing thread is on, else the first. */
const ANY_MAC = "";

/**
 * New threads → Computers (docs/agents/settings.md): the order a thread meant for a Mac takes his own computers in,
 * whether a batch's threads are spread over them by load ("Balance across my computers", on unless he turns it off), and
 * the Mac a new release builds on (`hosts.order`, `hosts.balance`, `hosts.releaseMac`, kept on the box). Drawn only once the box
 * names two or more computers to order; until then, and when the read fails, nothing: there is nothing to choose. A key
 * that may not change the set reads the words alone, and the box out of reach holds both controls.
 */
function ComputersSection() {
  const link = registry.primary();
  const read = useHostRead(link, () => link.request<HostsState>("hosts.get", {}));
  const may = useLinkMay(link.environmentId, "hosts.set", { settings: null });
  const nameOf = useComputerNames();
  const saved = useSaved();
  const balanced = useSaved();
  const [ordering, setOrdering] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  // Changes this section has sent and not yet heard of. A second change made while the first still saves is laid
  // on the set the host confirmed plus these; one the host refuses is dropped from them and from nothing else.
  const flights = useRef<Partial<Pick<HostSettings, "order" | "releaseMac" | "balance">>[]>([]);
  const confirmed = useRef<HostSettings | null>(null);
  const state = read.value;
  if (!state || state.computers.length < 2) return null;
  const blocked = homeNote(state.home).blocked;
  // With no order of his own, the order the app uses (the box, then a computer he is not at), so the row and
  // Balance never disagree.
  const computers = inOrder(state.settings.order.length ? state.settings.order : (state.defaultOrder ?? []), state.computers);
  const nameFor = (id: string): string => nameOf(id, state.computers.find((c) => c.id === id)?.name).name;
  // The marks and the computers held back are not this section's, and Balance is sent only by its own switch: a set without either keeps what
  // the host stores (MarkRow writes the marks).
  const write = async (change: Partial<Pick<HostSettings, "order" | "releaseMac" | "balance">>): Promise<void> => {
    flights.current.push(change);
    const held = confirmed.current ?? state.settings;
    const { marks: _marks, balance: _balance, held: _held, ...kept } = Object.assign({}, held, ...flights.current) as HostSettings;
    // With nothing left in flight the page's own read is the set again. No try/finally: the React Compiler takes none.
    const landed = (): void => {
      flights.current = flights.current.filter((c) => c !== change);
      if (!flights.current.length) confirmed.current = null;
    };
    await link.request("hosts.set", { settings: { ...kept, ...("balance" in change ? { balance: change.balance } : {}) } }).then(
      () => {
        confirmed.current = { ...(confirmed.current ?? state.settings), ...change };
        read.set({ ...state, settings: confirmed.current, overridden: true });
        landed();
      },
      (refused: unknown) => {
        landed();
        throw refused;
      },
    );
  };
  const macs = computers.filter((c) => c.platform === "darwin");
  const releaseMac = state.settings.releaseMac;
  const options = [
    { value: ANY_MAC, label: "Any Mac" },
    ...macs.map((c) => ({ value: c.id, label: nameFor(c.id) })),
    ...(releaseMac && !macs.some((c) => c.id === releaseMac) ? [{ value: releaseMac, label: nameFor(releaseMac) }] : []),
  ];
  return (
    <SettingSection of="defaults.computerOrder">
      <SettingRow
        id="defaults.computerOrder"
        description={computers.map((c) => nameFor(c.id)).join(", ")}
        onOpen={may && !blocked ? () => setOrdering(true) : undefined}
        openLabel="Change the order of computers"
      />
      <SettingRow id="defaults.balance" saved={may ? balanced : undefined} description="A batch's builds and research start on the first computer with room.">
        {may ? (
          <SettingSwitch
            label="Balance across my computers"
            on={balanceOn(state.settings)}
            disabled={blocked}
            onChange={(on) => balanced.run(() => write({ balance: on }))}
          />
        ) : (
          <ValueWords>{balanceOn(state.settings) ? "On" : "Off"}</ValueWords>
        )}
      </SettingRow>
      {options.length > 1 ? (
        <SettingRow id="defaults.releaseMac" saved={may ? saved : undefined} description="A new release builds and signs there.">
          {may ? (
            <ChoiceSelect
              label="Releases run on"
              value={chosen ?? releaseMac ?? ANY_MAC}
              options={options}
              disabled={blocked}
              onChange={(value) => {
                setChosen(value);
                void saved.run(() => write({ releaseMac: value || null })).then(() => setChosen(null));
              }}
            />
          ) : (
            <ValueWords>{releaseMac ? nameFor(releaseMac) : "Any Mac"}</ValueWords>
          )}
        </SettingRow>
      ) : null}
      {ordering ? (
        <ComputerOrderDialog computers={computers} onClose={() => setOrdering(false)} onSave={(order) => write({ order })} />
      ) : null}
    </SettingSection>
  );
}
