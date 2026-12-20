import { useEffect, useState } from "react";
import { HIDES_EMPTY } from "./computers/read";
import { ReadFailure } from "./parts/ReadFailure";
import type { ComputerAppVerdict, ComputerServiceState, ComputerSettings } from "@server/shared/contract-computer";
import { verdictWords } from "@server/shared/computer/words";
import type { MacBridgeHostPolicy } from "@server/shared/contract-macbridge";
import { confirmAction } from "../../chrome/ConfirmDialog";
import { PageEmpty, PageError, PageRow, PageRowsSkeleton, PageSection } from "../../components/page";
import { SettingSwitch } from "../../components/setting-switch";
import { BusyLabel, Button } from "../../components/ui/button";
import { StatusMark, computerServiceMarkOf } from "../../components/ui/status";
import { setComputerService, useComputerService } from "../../lib/computerSessions";
import { registry } from "../../lib/connection";
import { useHostRead } from "../../lib/connection/hostRead";
import type { Link } from "../../lib/connection/link";
import { refreshMacBridgeHosts, useMacBridgeHosts } from "../../lib/macBridge";
import { openMaySheet } from "../../lib/settings/maySheet";
import { thisDesktopInLine } from "../../lib/native";
import { useComputerNames } from "../../lib/settings/computerName";
import { refusalWords } from "../../lib/settingsHome";
import {
  forgetComputerApps,
  onComputerSettings,
  readComputerSettings,
  retryComputerService,
  setComputerSettings,
  sortApps,
  useComputerPermissions,
} from "../../lib/tcserver/computerSettings";
import { ListFilter, useListFilter } from "./parts/ListFilter";
import { Permissions } from "./parts/Permissions";
import { OpenCue, SettingRow, SettingSection } from "./parts/SettingRow";
import { useSaved, type Saved } from "./parts/useSaved";

/**
 * Settings › Computer use, on this Mac's own computer (`computer.*`): how threads use this Mac's apps. The helper's
 * row only while it is down; the pictures kept of each step, who may watch and whether a Take over of the whole screen holds while he is
 * here, each saved with the mark; who may use the apps
 * (threads here always, each linked computer as Sharing set it); the two macOS grants, the one place both are listed;
 * and every app it learned, with Forget.
 */
export function ComputerPage() {
  const link = registry.primary();
  const mac = thisDesktopInLine();
  const service = useComputerService(link.environmentId);
  const settings = useHostRead(link, () => readComputerSettings(link));
  const { set } = settings;
  const perms = useComputerPermissions(link, service);
  useEffect(() => onComputerSettings(link, set), [link, set]);


  return (
    <>
      <PageSection className={HIDES_EMPTY}>
        <HelperRow link={link} service={service} />
        {settings.value ? (
          <>
            <SettingsRows link={link} value={settings.value} onSaved={set} />
            <SignInRow />
          </>
        ) : settings.error ? (
          <ReadFailure computer={link.environmentId} error={settings.error} retry={settings.retry} />
        ) : (
          <PageRowsSkeleton rows={[{ control: "switch" }, { control: "switch" }]} />
        )}
      </PageSection>

      <WhoMayUse mac={mac} />

      <SettingSection of="computer.accessibility">
        {perms.value === null ? (
          <ReadFailure computer={link.environmentId} error="Couldn't read the permissions" retry={perms.retry} />
        ) : perms.error ? (
          <ReadFailure computer={link.environmentId} error={perms.error} retry={perms.retry} />
        ) : (
          <Permissions
            accessibility={perms.value ? perms.value.accessibility : null}
            screen={perms.value ? perms.value.screenRecording : null}
            without={{ accessibility: "Threads cannot read or use an app without it", screen: "Threads cannot see a window without it" }}
          />
        )}
      </SettingSection>

      {/* One failed read is one line, said once in the first section: the apps it also feeds wait for its Retry. */}
      {settings.value === undefined && settings.error ? null : <AppsSection link={link} apps={settings.value?.apps} onForgot={set} />}
    </>
  );
}

/** The settings, each asked of this computer and saved with the mark; a refusal puts the control back. */
function SettingsRows({ link, value, onSaved }: { link: Link; value: ComputerSettings; onSaved: (settings: ComputerSettings) => void }) {
  const pictures = useSaved();
  const watch = useSaved();
  const takeover = useSaved();
  const save = (saved: Saved, patch: Partial<Omit<ComputerSettings, "apps">>) => saved.run(async () => onSaved(await setComputerSettings(link, patch)));

  return (
    <>
      <SettingRow id="computer.pictures" saved={pictures}>
        <SettingSwitch
          label="Keep pictures of each step"
          on={value.keepPictures}
          onChange={async (keep) => {
            // Off deletes what was kept: it asks first.
            if (!keep) {
              const yes = await confirmAction({
                title: "Stop keeping pictures",
                body: "The pictures kept of each step are deleted. The steps and what was read stay.",
                action: "Delete pictures",
                danger: true,
              });
              if (!yes) return false;
            }
            return save(pictures, { keepPictures: keep });
          }}
        />
      </SettingRow>
      <SettingRow id="computer.watch" saved={watch}>
        <SettingSwitch label="Let my other devices watch" on={value.videoRemote} onChange={(on) => save(watch, { videoRemote: on })} />
      </SettingRow>
      {/* his Take over of this whole screen from elsewhere, refused while he uses it here unless this is on; a host before it says nothing */}
      {value.videoRemote && value.screenTakeover !== undefined ? (
        <SettingRow id="computer.takeover" saved={takeover}>
          <SettingSwitch label="Allow Take over while I'm using it" on={value.screenTakeover} onChange={(on) => save(takeover, { screenTakeover: on })} />
        </SettingRow>
      ) : null}
    </>
  );
}

/**
 * His switch for sign-in with 1Password, kept by this Mac's main process and set only from his window (src/main/keys/
 * setting.ts). Off by default. Drawn only where this computer can have it: a Mac with Docket's window.
 */
export function SignInRow() {
  const b = typeof window === "undefined" ? undefined : window.tcBrowser;
  const [value, setValue] = useState<{ on: boolean; available: boolean } | null>(null);
  const saved = useSaved();
  useEffect(() => {
    void b?.signInSetting?.().then(setValue);
  }, [b]);
  if (!b?.setSignInSetting || !value?.available) return null;
  return (
    <SettingRow id="computer.signIn" saved={saved} description="Needs 1Password and Touch ID on this Mac.">
      <SettingSwitch
        label="Sign in with 1Password"
        on={value.on}
        onChange={(on) =>
          saved.run(async () => {
            const next = await b.setSignInSetting(on);
            if (!next || next.on !== on) throw new Error("This Mac didn't take the change");
            setValue(next);
          })
        }
      />
    </SettingRow>
  );
}

/** The helper's state, only while it cannot run; Try again only while it is down after crashes. */
function HelperRow({ link, service }: { link: Link; service: ComputerServiceState | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!service || (service.state !== "down" && service.state !== "unavailable")) return null;
  const mark = computerServiceMarkOf(service);
  const retry = async () => {
    setBusy(true);
    setError(null);
    try {
      setComputerService(link.environmentId, await retryComputerService(link));
    } catch (err) {
      setError(refusalWords(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    // A mark with its detail and Try again outgrow a narrow page: they take a line of their own there.
    <SettingRow id="computer.helper" error={error} wide={mark.detail !== undefined}>
      <StatusMark state={mark.state} word={mark.word} detail={mark.detail} glyph={mark.state !== "idle"} />
      {service.state === "down" ? (
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => void retry()}>
          <BusyLabel busy={busy} label="Try again" />
        </Button>
      ) : null}
    </SettingRow>
  );
}

/** What a linked computer may do with this Mac's apps, as Sharing set it. */
export function appsWords(pc: Pick<MacBridgeHostPolicy, "computer" | "computerLive" | "computerUnavailable">): string {
  if (!pc.computer) return "Not allowed";
  const why = pc.computerUnavailable;
  // His grant stands; the reason this Mac cannot serve it now is the host's own sentence.
  if (why) return `Allowed. ${why}`;
  return pc.computerLive > 0 ? `Allowed, ${pc.computerLive} using it now` : "Allowed";
}

/** Threads here always may; each linked computer by its own name, a row that opens what it may do on this Mac (its sheet). */
function WhoMayUse({ mac }: { mac: string }) {
  const hosts = useMacBridgeHosts();
  const names = useComputerNames();
  useEffect(() => {
    void refreshMacBridgeHosts().catch(() => {});
  }, []);
  return (
    <SettingSection of="computer.others" vars={{ mac }}>
      <SettingRow id="computer.own" vars={{ mac }} description="Always" />
      {hosts.map((host) => {
        const name = names(host.environmentId, host.name).name;
        return (
          <PageRow
            key={host.environmentId}
            data-computer={host.environmentId}
            title={name}
            description={appsWords(host)}
            onOpen={() => openMaySheet(host.environmentId)}
            openLabel={name}
          >
            <OpenCue />
          </PageRow>
        );
      })}
    </SettingSection>
  );
}

/** An app's name; one saved before names were kept is said as one, never as its bundle id. */
export const appName = (app: Pick<ComputerAppVerdict, "name">): string => app.name ?? "An app with no name";

/** Every app it learned, with Forget; the next call to a forgotten app learns it again, so one asks nothing. Forget
 *  all… asks first. */
function AppsSection({
  link,
  apps,
  onForgot,
}: {
  link: Link;
  apps: ComputerAppVerdict[] | undefined;
  onForgot: (settings: Awaited<ReturnType<typeof forgetComputerApps>>) => void;
}) {
  // The app being forgotten ("" for all), and a refusal with the key it belongs to.
  const [forgetting, setForgetting] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ key: string; line: string } | null>(null);
  const sorted = apps ? sortApps(apps) : [];
  const filter = useListFilter(sorted, appName);
  const forget = async (bundleId: string | null) => {
    const key = bundleId ?? "";
    if (bundleId === null) {
      const yes = await confirmAction({
        title: "Forget every app",
        body: `Docket forgets what it learned about driving ${sorted.length} apps. Each is learned again the next time a thread uses it.`,
        action: "Forget all",
        danger: true,
      });
      if (!yes) return;
    }
    setForgetting(key);
    setRefused(null);
    try {
      onForgot(await forgetComputerApps(link, bundleId));
    } catch (err) {
      setRefused({ key, line: refusalWords(err) });
    } finally {
      setForgetting(null);
    }
  };
  return (
    <SettingSection of="computer.apps">
      {apps ? (
        sorted.length ? (
          <>
            <ListFilter filter={filter} label="Find an app" />
            {filter.shown.map((app) => {
              const name = appName(app);
              return (
                <PageRow
                  key={app.bundleId}
                  data-app={app.bundleId}
                  title={name}
                  description={verdictWords(app.classes) ?? undefined}
                  error={refused?.key === app.bundleId ? refused.line : undefined}
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                    aria-label={`Forget ${app.name ?? "an app with no name"}`}
                    disabled={forgetting !== null}
                    onClick={() => void forget(app.bundleId)}
                  >
                    <BusyLabel busy={forgetting === app.bundleId} label="Forget" />
                  </Button>
                </PageRow>
              );
            })}
            {/* It asks first and forgets them all: last in its section, after the apps it forgets, its refusal under it. */}
            {sorted.length >= 2 ? (
              <div className="pt-2">
                <Button
                  data-setting="computer.forgetAll"
                  variant="ghost"
                  size="sm"
                  className="-ms-2.5 text-muted-foreground hover:text-destructive"
                  disabled={forgetting !== null}
                  onClick={() => void forget(null)}
                >
                  {/* The word hangs on the app names' edge; the spinner's room is after it, never before. */}
                  <BusyLabel busy={forgetting === ""} label="Forget all…" align="start" />
                </Button>
              </div>
            ) : null}
            {refused?.key === "" ? <PageError>{refused.line}</PageError> : null}
          </>
        ) : (
          <PageEmpty>No apps used yet</PageEmpty>
        )
      ) : (
        <PageRowsSkeleton rows={[{ description: true, control: "button" }, { control: "button" }]} />
      )}
    </SettingSection>
  );
}
