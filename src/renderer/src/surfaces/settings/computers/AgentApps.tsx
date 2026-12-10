import { useState } from "react";
import { HarnessIcon } from "../../../chrome/HarnessIcon";
import { PageEmpty, PageRow, PageSection } from "../../../components/page";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../../../components/ui/sheet";
import { computerInLine } from "../../../lib/settings/computerName";
import { BusyLabel, Button } from "../../../components/ui/button";
import type { AntigravityPathState } from "@server/shared/contract-antigravity";
import { agentApp, installLine } from "@shared/agentApps";
import { harnessInstallCommand, probeHarnessAvailability } from "../../../lib/harness/availability";
import { useHostPlatform } from "../../../lib/hostPlatform";
import { refreshHarnessCatalogs } from "../../../lib/harness/registry";
import { refusalWords } from "../../../lib/settingsHome";
import { HARNESSES, HARNESS_TITLE, type HarnessId } from "../../../lib/session";
import { offeredHarnesses } from "../../../lib/models";
import type { Doctor, DoctorRow } from "../../../lib/tcserver/catalog";
import { CopyButton } from "../hosts/CopyButton";
import type { Host } from "../parts/hostRpc";
import { SettingRow, SettingSection } from "../parts/SettingRow";
import { useSaved } from "../parts/useSaved";
import { ValueWords } from "../parts/ValueWords";
import { CommitField } from "../hosts/CommitField";
import { SectionRead, lacksMethod, useComputerRead } from "./read";

/** "2.1.263 (Claude Code)" → "2.1.263"; "codex-cli 0.162.1" → "0.162.1": the row's title already names the app. */
export function versionWords(version: string): string {
  const bare = version.replace(/\s*\([^)]*\)\s*$/, "").trim();
  return /\d/.test(bare) ? bare.replace(/^[^\d]*(?=\d)/, "") : bare;
}

/** "2 threads still on 2.1.280, 1 on 2.1.300": the threads running a version other than the one installed. */
export function olderThreadsWords(older: readonly { version: string; count: number }[]): string {
  return older.map(({ version, count }, i) => (i === 0 ? `${count} ${count === 1 ? "thread" : "threads"} still on ${version}` : `${count} on ${version}`)).join(", ");
}

/**
 * The agent apps one computer has (`doctor.get` with `updates`, a read any key may make): each with its version; the ones it lacks
 * behind one row, "N more you can install", whose sheet offers Install where this window may ask that computer
 * (`providers.install`, plan one's manage table: his own computers and the box, never a given or managed one) and its
 * maker gives an installer for that platform, else the command behind Copy. An app with a newer version out reads
 * "2.1.311 → 2.1.320". Update is offered where Docket can run the installer (`update.canUpdate`) and this window may ask
 * (`providers.update`), from any of his windows (K2); elsewhere, or where Docket will not run it, the exact command is
 * behind Copy. Threads still running an older version are counted under the version. On Windows an update he pressed
 * waits for the app's threads mid-turn ("Updates when 2 threads finish"), and Pause and update goes at once.
 * Antigravity is offered only once agy is installed and signed in there (docs/agents/antigravity.md rule 5), so where
 * agy is not found it joins the apps to install, an app to install and nothing more, and the path agy is looked for
 * at has its row (`AgyPathRow`).
 */
export function AgentApps({ host, rows }: { host: Host; rows: "here" | "pc" }) {
  const doctor = useComputerRead<Doctor>(host, "doctor.get", { params: { updates: true } });
  const [installing, setInstalling] = useState(false);
  const platform = useHostPlatform(host.environmentId);
  return (
    <SettingSection of={`${rows}.apps`}>
      <SectionRead read={doctor} computer={host.environmentId} rows={HARNESSES.slice(0, 3).map(() => ({ description: true, media: true, control: "none" as const }))}>
        {(value) => {
          // The apps it has, each a row; the rest, which most never install, behind one row that opens their commands.
          const offered = offeredHarnesses(host.environmentId);
          const has = offered.filter((harness) => value[harness]?.found);
          const missing = offered.filter((harness) => !value[harness]?.found);
          // agy not found: it is one more to install. Found but signed out, its sign-in is on Accounts.
          if (!offered.includes("antigravity") && value.antigravity && !value.antigravity.found) missing.push("antigravity");
          return (
            <>
              {has.length === 0 ? <PageEmpty>None installed</PageEmpty> : null}
              {has.map((harness) => (
                <AppRow
                  key={harness}
                  host={host}
                  harness={harness}
                  row={value[harness]!}
                  onRow={(row) => doctor.set({ ...value, [harness]: row })}
                />
              ))}
              {missing.length > 0 ? (
                <SettingRow id={`${rows}.install`} vars={{ n: missing.length }} onOpen={() => setInstalling(true)} openLabel="Agent apps you can install" />
              ) : null}
              <AgyPathRow host={host} id={`${rows}.agyPath`} onChanged={doctor.retry} />
              <InstallSheet
                open={installing}
                onOpenChange={setInstalling}
                host={host}
                apps={missing}
                computer={computerInLine(host.name)}
                platform={platform}
                onInstalled={(harness, row) => doctor.set({ ...value, [harness]: row })}
              />
            </>
          );
        }}
      </SectionRead>
    </SettingSection>
  );
}

/** The agent apps a computer does not have: Install where this window may and the maker gives an installer there, else
 *  the command behind Copy. An app installed leaves the sheet. */
function InstallSheet({
  open,
  onOpenChange,
  host,
  apps,
  computer,
  platform,
  onInstalled,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  host: Host;
  apps: readonly HarnessId[];
  computer: string;
  /** The computer's platform: Windows takes its own command where the maker gives one. */
  platform: string | undefined;
  onInstalled: (harness: HarnessId, row: DoctorRow) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" data-install-sheet="">
        <SheetHeader>
          <SheetTitle>Agent apps you can install</SheetTitle>
          <SheetDescription>On {computer}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-5 pb-5">
          <PageSection>
            {apps.map((harness) => (
              <InstallRow key={harness} host={host} harness={harness} platform={platform} onInstalled={(row) => onInstalled(harness, row)} />
            ))}
          </PageSection>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** That computer's pickers list the app's models anew; a computer this window has dropped meanwhile is passed over. */
function refreshPickers(environmentId: string, harness: HarnessId): void {
  try {
    void probeHarnessAvailability({ force: true, environmentId });
    void refreshHarnessCatalogs([harness]);
  } catch {
    // Nothing to refresh there.
  }
}

function InstallRow({ host, harness, platform, onInstalled }: { host: Host; harness: HarnessId; platform: string | undefined; onInstalled: (row: DoctorRow) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = HARNESS_TITLE[harness];
  const app = agentApp(harness);
  const install = harnessInstallCommand(harness, platform);
  // The host runs only its maker's line for its own platform; its platform unknown, the host says why if it has none.
  const runs = !!app && host.may("providers.install") && (platform === undefined || !!installLine(app, platform));
  const press = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      onInstalled(await host.request<DoctorRow>("providers.install", { provider: harness }));
      refreshPickers(host.environmentId, harness);
    } catch (err) {
      setError(refusalWords(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <PageRow
      data-agent-app={harness}
      media={<HarnessIcon harness={harness} className="size-4" />}
      title={title}
      description={install || runs ? undefined : "No command to copy"}
      error={error ? <span className="whitespace-pre-line">{error}</span> : undefined}
    >
      {runs ? (
        <Button variant="ghost" size="sm" onClick={() => void press()} disabled={busy}>
          <BusyLabel busy={busy} label="Install" />
        </Button>
      ) : install ? (
        <CopyButton text={install} label={`Copy the command that installs ${title}`} />
      ) : null}
    </PageRow>
  );
}

/** Where Google's installer puts agy, which the lookup tries after the path he sets (drivers/binaries.ts `agyCandidates`). */
const agyHome = (platform: string | undefined): string => (platform === "win32" ? "%LOCALAPPDATA%\\agy\\bin\\agy.exe" : "~/.local/bin/agy");

/**
 * The path agy is looked for at first on one computer (`antigravity.binaryPath`), for an agy the installer did not
 * put in its own place. Empty, the installer's place and the login PATH are tried. The field shows the agy in use as
 * its placeholder; a path whose agy does not pass the lookup says why. A computer on a Docket from before the row has
 * no such method, and no row.
 */
function AgyPathRow({ host, id, onChanged }: { host: Host; id: string; onChanged: () => void }) {
  const read = useComputerRead<AntigravityPathState>(host, "antigravity.path");
  const saved = useSaved();
  const platform = useHostPlatform(host.environmentId);
  const manage = host.may("antigravity.path.set");
  if (read.value === undefined && lacksMethod(read.error)) return null;
  return (
    <SectionRead read={read} computer={host.environmentId} rows={[{ control: manage ? "field" : "none" }]}>
      {(state) => (
        <SettingRow id={id} saved={saved} description={state.error ? <span className="text-warning">{state.error}</span> : undefined}>
          {manage ? (
            <CommitField
              aria-label="Path to agy"
              value={state.setting ?? ""}
              placeholder={state.using?.path ?? agyHome(platform)}
              className="w-64 @max-[30rem]/page:w-full"
              onCommit={(path) =>
                saved.run(async () => {
                  read.set(await host.request<AntigravityPathState>("antigravity.path.set", { path: path || null }));
                  // The apps above and this window's pickers read agy's lookup again.
                  onChanged();
                  void probeHarnessAvailability({ force: true, environmentId: host.environmentId });
                })
              }
            />
          ) : (
            <ValueWords>{state.setting ?? state.using?.path ?? agyHome(platform)}</ValueWords>
          )}
        </SettingRow>
      )}
    </SectionRead>
  );
}

function AppRow({ host, harness, row, onRow }: { host: Host; harness: HarnessId; row: DoctorRow; onRow: (row: DoctorRow) => void }) {
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const update = async (when?: "now"): Promise<void> => {
    setUpdating(true);
    setError(null);
    try {
      onRow(await host.request<DoctorRow>("providers.update", when ? { provider: harness, when } : { provider: harness }));
      refreshPickers(host.environmentId, harness);
    } catch (err) {
      setError(refusalWords(err));
    } finally {
      setUpdating(false);
    }
  };
  const title = HARNESS_TITLE[harness];
  const plan = row.update;
  const version = row.version ? versionWords(row.version) : "Installed";
  // A control only where an update may be out: newer published, or the newest unknown.
  const offer = plan ? plan.behind || !plan.newest : false;
  const waiting = plan?.waitingOn ?? 0;
  return (
    <PageRow
      data-agent-app={harness}
      media={<HarnessIcon harness={harness} className="size-4" />}
      title={title}
      description={
        <>
          <span className="block tabular-nums">{plan?.behind && plan.newest ? `${version} → ${plan.newest}` : version}</span>
          {waiting > 0 ? <span className="block tabular-nums">{`Updates when ${waiting} ${waiting === 1 ? "thread finishes" : "threads finish"}`}</span> : null}
          {row.olderThreads?.length ? <span className="block tabular-nums">{olderThreadsWords(row.olderThreads)}</span> : null}
          {plan?.behind && !plan.canUpdate && plan.why ? <span className="block">{plan.why}</span> : null}
          {row.error ? <span className="block text-warning">{row.error}</span> : null}
        </>
      }
      error={error ? <span className="whitespace-pre-line">{error}</span> : undefined}
    >
      {offer && plan?.canUpdate && host.may("providers.update") ? (
        <Button variant="ghost" size="sm" onClick={() => void update(waiting > 0 ? "now" : undefined)} disabled={updating}>
          <BusyLabel busy={updating} label={waiting > 0 ? "Pause and update" : "Update"} />
        </Button>
      ) : offer && plan?.command ? (
        <CopyButton text={plan.command} label={`Copy the command that updates ${title}`} />
      ) : null}
    </PageRow>
  );
}
