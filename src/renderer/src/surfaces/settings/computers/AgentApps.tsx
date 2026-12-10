import { useState } from "react";
import { HarnessIcon } from "../../../chrome/HarnessIcon";
import { PageEmpty, PageRow, PageSection } from "../../../components/page";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../../../components/ui/sheet";
import { computerInLine } from "../../../lib/settings/computerName";
import { BusyLabel, Button } from "../../../components/ui/button";
import { LOCAL_ENVIRONMENT_ID, WEB_ENVIRONMENT_ID, registry } from "../../../lib/connection";
import type { AntigravityPathState } from "@server/shared/contract-antigravity";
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

/** This window is the computer's own: its server, or the box serving its own page. */
export const ownWindowOf = (environmentId: string): boolean =>
  environmentId === LOCAL_ENVIRONMENT_ID || environmentId === WEB_ENVIRONMENT_ID || environmentId === registry.primaryEnvironmentId;

/**
 * The agent apps one computer has (`doctor.get` with `updates`, a read any key may make): each with its version; the ones it lacks
 * behind one row, "N more you can install", whose sheet holds each one's command behind Copy. An app with a newer version
 * out reads "2.1.311 → 2.1.320". Update is offered where Docket can run the installer (`update.canUpdate`), and only in
 * that computer's own window: an update elsewhere would run where no one sees it go. Elsewhere, or where Docket will not
 * run it, the exact command is behind Copy. Threads still running an older version are counted under the version.
 * Antigravity is offered only once agy is installed and signed in there (docs/agents/antigravity.md rule 5), so where
 * agy is not found it joins the apps to install, an app to install and nothing more, and the path agy is looked for
 * at has its row (`AgyPathRow`).
 */
export function AgentApps({ host, rows }: { host: Host; rows: "here" | "pc" }) {
  const doctor = useComputerRead<Doctor>(host, "doctor.get", { params: { updates: true } });
  const own = ownWindowOf(host.environmentId);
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
                  own={own}
                  onRow={(row) => doctor.set({ ...value, [harness]: row })}
                />
              ))}
              {missing.length > 0 ? (
                <SettingRow id={`${rows}.install`} vars={{ n: missing.length }} onOpen={() => setInstalling(true)} openLabel="Agent apps you can install" />
              ) : null}
              <AgyPathRow host={host} id={`${rows}.agyPath`} onChanged={doctor.retry} />
              <InstallSheet open={installing} onOpenChange={setInstalling} apps={missing} computer={computerInLine(host.name)} platform={platform} />
            </>
          );
        }}
      </SectionRead>
    </SettingSection>
  );
}

/** The agent apps a computer does not have, each with the command that installs it behind Copy. */
function InstallSheet({
  open,
  onOpenChange,
  apps,
  computer,
  platform,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  apps: readonly HarnessId[];
  computer: string;
  /** The computer's platform: Windows takes its own command where the maker gives one. */
  platform: string | undefined;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" data-install-sheet="">
        <SheetHeader>
          <SheetTitle>Agent apps you can install</SheetTitle>
          <SheetDescription>Each command runs in a terminal on {computer}.</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-5 pb-5">
          <PageSection>
            {apps.map((harness) => {
              const install = harnessInstallCommand(harness, platform);
              const title = HARNESS_TITLE[harness];
              return (
                <PageRow
                  key={harness}
                  data-agent-app={harness}
                  media={<HarnessIcon harness={harness} className="size-4" />}
                  title={title}
                  description={install ? undefined : "No command to copy"}
                >
                  {install ? <CopyButton text={install} label={`Copy the command that installs ${title}`} /> : null}
                </PageRow>
              );
            })}
          </PageSection>
        </div>
      </SheetContent>
    </Sheet>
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

function AppRow({ host, harness, row, own, onRow }: { host: Host; harness: HarnessId; row: DoctorRow; own: boolean; onRow: (row: DoctorRow) => void }) {
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const update = async (): Promise<void> => {
    setUpdating(true);
    setError(null);
    try {
      onRow(await host.request<DoctorRow>("providers.update", { provider: harness }));
      // This window's picker lists the new version's models.
      void probeHarnessAvailability({ force: true });
      void refreshHarnessCatalogs([harness]);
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
  return (
    <PageRow
      data-agent-app={harness}
      media={<HarnessIcon harness={harness} className="size-4" />}
      title={title}
      description={
        <>
          <span className="block tabular-nums">{plan?.behind && plan.newest ? `${version} → ${plan.newest}` : version}</span>
          {row.olderThreads?.length ? <span className="block tabular-nums">{olderThreadsWords(row.olderThreads)}</span> : null}
          {plan?.behind && !plan.canUpdate && plan.why ? <span className="block">{plan.why}</span> : null}
          {row.error ? <span className="block text-warning">{row.error}</span> : null}
        </>
      }
      error={error ? <span className="whitespace-pre-line">{error}</span> : undefined}
    >
      {offer && own && plan?.canUpdate ? (
        <Button variant="ghost" size="sm" onClick={() => void update()} disabled={updating}>
          <BusyLabel busy={updating} label="Update" />
        </Button>
      ) : offer && plan?.command ? (
        <CopyButton text={plan.command} label={`Copy the command that updates ${title}`} />
      ) : null}
    </PageRow>
  );
}
