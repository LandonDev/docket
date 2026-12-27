import type { AdmissionState } from "@server/shared/contract-admission";
import type { AttachmentSettings } from "@server/shared/contract-attachments";
import { DRAIN_CEILING_MAX_MIN, DRAIN_WINDOW_MAX_MIN, type DrainSettings } from "@server/shared/contract-drain";
import type { KeeperState } from "@server/shared/contract-keeper";
import type { LimitSettings } from "@server/shared/contract-limits";
import { RESUME_CAP_WORDS } from "@server/shared/limitResume";
import { FABLE_RETURN_FEATURE } from "@server/shared/capabilities";
import type { RemoteStatus } from "@server/shared/contract-remote";
import { PageSection, type SkeletonRow } from "../../../components/page";
import { SettingSwitch } from "../../../components/setting-switch";
import { Button } from "../../../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../components/ui/tooltip";
import { forgetAttachmentSettings } from "../../../lib/attachmentUpload";
import { LOCAL_ENVIRONMENT_ID, registry, useEnvironmentStatus } from "../../../lib/connection";
import { useHostPlatform } from "../../../lib/hostPlatform";
import { harnessOffered } from "../../../lib/models";
import { computerInLine } from "../../../lib/settings/computerName";
import { CommitField } from "../hosts/CommitField";
import { ManagedLine } from "../parts/ManagedLine";
import { SettingRow, SettingSection } from "../parts/SettingRow";
import { useSaved } from "../parts/useSaved";
import { ValueWords } from "../parts/ValueWords";
import type { Host } from "../parts/hostRpc";
import { HoldRows } from "./HoldRows";
import { HIDES_EMPTY, SectionRead, lacksMethod, useComputerRead } from "./read";
import { budgetWords, runningWords } from "./words";

const MB = 1024 * 1024;

/**
 * A number's unit after its field, in the row's muted 12px, in a column of its own 24px wide: every field of the
 * section ends on one right edge, and a field with no unit keeps the column empty (`NoUnit`). A key that may only
 * read sees the value and its unit as one phrase of words ("200 MB"), on the column's edge as On and Off are.
 */
const Unit = ({ children }: { children: string }) => <span data-unit="" className="w-6 shrink-0 text-xs text-muted-foreground">{children}</span>;
const NoUnit = () => <span data-unit="" aria-hidden className="w-6 shrink-0" />;
/** A field's bone, ended where the field ends: the unit column's 24px and the 8px gap before it. */
const FIELD_BONE = "me-8";

/**
 * Threads at once, Tell me a thread is stuck after, Largest attachment and the two rows of what a thread does at a
 * usage limit (`LimitRows`), for one computer, asked of that computer over its own link (docs/agents/settings.md "The pages: computers"). `rows` is the map's prefix: `here` on this
 * Mac's Threads page, `pc` on another computer's page, under "Threads on <computer>". A key that may only read sees
 * what it may read as words and one line saying who can change them (`saysWhoCan`; a computer's page says it once,
 * under its title). The stuck clock can be read only by a key that may change it, so for any other key it is left
 * out: the line saying who can covers it.
 */
export function ThreadsRows({ host, rows, saysWhoCan = true }: { host: Host; rows: "here" | "pc"; saysWhoCan?: boolean }) {
  const admission = useComputerRead<AdmissionState>(host, "admission.get", { poll: true });
  const manage = host.may("admission.set", { cap: 1 });
  // The stuck clock sits with the listener's settings (`remote.*`), which never cross the relay: a far page leaves it out.
  const stuck = manage && host.may("remote.status");
  const status = useComputerRead<RemoteStatus>(host, "remote.status", { skip: !stuck });
  const attachments = useComputerRead<AttachmentSettings>(host, "attachment.settings");
  const vars = { computer: computerInLine(host.name) };
  // A field's bone where the field lands: before its 24px unit column and the 8px gap to it (`Unit`, `NoUnit`). A
  // key that may only read sees words on the column's edge, so its bones end there.
  const field: SkeletonRow = { control: "number", controlClassName: manage ? FIELD_BONE : undefined };
  const body = (
    <SectionRead read={admission} computer={host.environmentId} rows={[{ ...field, description: true }, field, field]}>
      {(state) => (
        <>
          <HoldRows host={host} rows={rows} />
          <AtOnceRow host={host} id={`${rows}.atOnce`} state={state} onState={admission.set} manage={manage} />
          {stuck ? (
            <SectionRead read={status} computer={host.environmentId} rows={[field]}>
              {(value) => <StuckRow host={host} id={`${rows}.stuck`} status={value} onStatus={status.set} />}
            </SectionRead>
          ) : null}
          <SectionRead read={attachments} computer={host.environmentId} rows={[field]}>
            {(value) => <AttachmentRow host={host} id={`${rows}.attachment`} settings={value} onSettings={attachments.set} manage={manage} />}
          </SectionRead>
          <LimitRows host={host} rows={rows} manage={manage} />
          <KeeperRow host={host} id={`${rows}.keep`} />
          <DrainRows host={host} rows={rows} manage={manage} />
          {manage || !saysWhoCan ? null : <ManagedLine computer={host.name.name} />}
        </>
      )}
    </SectionRead>
  );
  // This Mac's Threads page is these rows under its own title; another computer's page names them.
  return rows === "here" ? <PageSection className={HIDES_EMPTY}>{body}</PageSection> : <SettingSection of="pc.atOnce" vars={vars}>{body}</SettingSection>;
}

function AtOnceRow({ host, id, state, onState, manage }: { host: Host; id: string; state: AdmissionState; onState: (s: AdmissionState) => void; manage: boolean }) {
  const saved = useSaved();
  const pin = (cap: number | null): Promise<boolean> => saved.run(async () => onState(await host.request<AdmissionState>("admission.set", { cap })));
  return (
    <SettingRow
      id={id}
      saved={saved}
      description={
        // What the default is sized from is a hover away, not a line.
        <Tooltip>
          <TooltipTrigger render={<span tabIndex={0} className="cursor-default rounded-sm tabular-nums focus-ring" />}>
            {`${runningWords(state)}${state.pinned === null ? ", the default" : ""}`}
          </TooltipTrigger>
          <TooltipContent>{budgetWords(state)}</TooltipContent>
        </Tooltip>
      }
    >
      {manage ? (
        <>
          {state.pinned !== null ? (
            <Button variant="link" size="xs" className="text-muted-foreground" onClick={() => void pin(null)}>
              Use default
            </Button>
          ) : null}
          <CommitField
            kind="int"
            aria-label="Threads at once"
            // The cap in force, in ink: the line says when it is the default.
            value={state.pinned ?? state.default}
            min={1}
            max={10_000}
            onCommit={(cap) => (cap === null ? undefined : pin(cap))}
          />
        </>
      ) : (
        <ValueWords className="tabular-nums">{state.cap}</ValueWords>
      )}
      {manage ? <NoUnit /> : null}
    </SettingRow>
  );
}

function StuckRow({ host, id, status, onStatus }: { host: Host; id: string; status: RemoteStatus; onStatus: (s: RemoteStatus) => void }) {
  const saved = useSaved();
  return (
    <SettingRow id={id} saved={saved}>
      <CommitField
        kind="int"
        aria-label="Minutes before a thread is stuck"
        value={status.stuckMinutes}
        min={1}
        max={1440}
        onCommit={(stuckMinutes) =>
          stuckMinutes === null ? undefined : saved.run(async () => onStatus(await host.request<RemoteStatus>("remote.settings.set", { stuckMinutes })))
        }
      />
      <Unit>min</Unit>
    </SettingRow>
  );
}

function AttachmentRow({
  host,
  id,
  settings,
  onSettings,
  manage,
}: {
  host: Host;
  id: string;
  settings: AttachmentSettings;
  onSettings: (s: AttachmentSettings) => void;
  manage: boolean;
}) {
  const saved = useSaved();
  const value = Math.round(settings.maxBytes / MB);
  return (
    <SettingRow id={id} saved={saved}>
      {manage ? (
        <CommitField
          kind="int"
          aria-label="Largest attachment in MB"
          value={value}
          min={1}
          max={100_000}
          onCommit={(next) =>
            next === null
              ? undefined
              : saved.run(async () => {
                  const answer = await host.request<AttachmentSettings>("attachment.settings.set", { maxBytes: next * MB });
                  // Every window sending to it reads the limit again.
                  forgetAttachmentSettings();
                  onSettings(answer);
                })
          }
        />
      ) : (
        // Read only, the value is words with its unit, on the column's edge as every other value said as words.
        <ValueWords className="tabular-nums">{`${value} MB`}</ValueWords>
      )}
      {manage ? <Unit>MB</Unit> : null}
    </SettingRow>
  );
}

/**
 * What a thread on this computer does at a usage limit (docs/agents/provider-traffic.md "Threads resume by
 * themselves"): go on by itself once the limit resets or after a turn the provider dropped, switch to Opus 5.6
 * when Fable runs out, and switch back once Fable has room (shared/fableReturn.ts). All three on until he turns one off. A fourth, where the computer offers Antigravity, moves a
 * thread to another Google account signed in there when its own runs out: off until he turns it on. A computer on a Docket from before these rows does not know
 * the method, and has no such rows: they are absent there. Any other failed read is said, with Retry.
 */
/** Why the Google switch is off until he turns it on (docs/agents/antigravity.md "Holding and switching"). */
const AGY_SWITCH_WORDS = "Google may suspend accounts used in turn";

function LimitRows({ host, rows, manage }: { host: Host; rows: "here" | "pc"; manage: boolean }) {
  const limits = useComputerRead<LimitSettings>(host, "limits.settings");
  // A computer from before the switch back to Fable draws two rows: its loading rows are two as well.
  const hello = useEnvironmentStatus(host.environmentId === LOCAL_ENVIRONMENT_ID ? registry.primaryEnvironmentId : host.environmentId).lastHello;
  const returns = hello?.features?.includes(FABLE_RETURN_FEATURE) ?? false;
  if (limits.value === undefined && lacksMethod(limits.error)) return null;
  return (
    <SectionRead read={limits} computer={host.environmentId} rows={[{ description: true, control: "switch" }, { control: "switch" }, ...(returns ? [{ control: "switch" as const }] : [])]}>
      {(value) => (
        <>
          <LimitRow host={host} id={`${rows}.resume`} field="resume" label="Resume after a usage limit or a dropped turn" description={RESUME_CAP_WORDS} settings={value} onSettings={limits.set} manage={manage} />
          <LimitRow host={host} id={`${rows}.fableFallback`} field="fableFallback" label="Switch to Opus 5.6 when Fable runs out" settings={value} onSettings={limits.set} manage={manage} />
          {value.fableReturn !== undefined && (
            <LimitRow host={host} id={`${rows}.fableReturn`} field="fableReturn" label="Switch back to Fable when it has room" settings={value} onSettings={limits.set} manage={manage} />
          )}
          {value.agySwitch !== undefined && harnessOffered("antigravity", host.environmentId) && (
            <LimitRow host={host} id={`${rows}.agySwitch`} field="agySwitch" label="Switch Google accounts when Antigravity runs out" description={AGY_SWITCH_WORDS} settings={value} onSettings={limits.set} manage={manage} />
          )}
        </>
      )}
    </SectionRead>
  );
}

function LimitRow({
  host,
  id,
  field,
  label,
  description,
  settings,
  onSettings,
  manage,
}: {
  host: Host;
  id: string;
  field: keyof LimitSettings;
  label: string;
  description?: string;
  settings: LimitSettings;
  onSettings: (s: LimitSettings) => void;
  manage: boolean;
}) {
  const saved = useSaved();
  const on = settings[field] ?? false;
  return (
    <SettingRow id={id} description={description} saved={manage ? saved : undefined}>
      {manage ? (
        <SettingSwitch label={label} on={on} onChange={(next) => saved.run(async () => onSettings(await host.request<LimitSettings>("limits.settings.set", { [field]: next })))} />
      ) : (
        <ValueWords>{on ? "On" : "Off"}</ValueWords>
      )}
    </SettingRow>
  );
}

/**
 * Open at login and keep running (src/main/keeper.ts, docs/agents/several-computers.md "Keep Docket running"): the
 * installed app on a Mac or a PC opens at login and comes back after a crash. Drawn there alone, so the box's page
 * holds no bone for it; a Docket from before the row (on a PC, before G4), or a dev build, offers none and has no row.
 */
function KeeperRow({ host, id }: { host: Host; id: string }) {
  const platform = useHostPlatform(host.environmentId);
  const keeps = platform === "darwin" || platform === "win32";
  const keeper = useComputerRead<KeeperState>(host, "keeper.get", { skip: !keeps });
  const manage = host.may("keeper.set", { on: true });
  const saved = useSaved();
  if (!keeps || (keeper.value === undefined && lacksMethod(keeper.error)) || keeper.value?.offered === false) return null;
  return (
    <SectionRead read={keeper} computer={host.environmentId} rows={[{ control: "switch" }]}>
      {(value) => (
        <SettingRow id={id} saved={manage ? saved : undefined}>
          {manage ? (
            <SettingSwitch
              label="Open at login and keep running"
              on={value.on}
              onChange={(on) => saved.run(async () => keeper.set(await host.request<KeeperState>("keeper.set", { on })))}
            />
          ) : (
            <ValueWords>{value.on ? "On" : "Off"}</ValueWords>
          )}
        </SettingRow>
      )}
    </SectionRead>
  );
}

/**
 * What an update of this computer waits for before its restart (docs/agents/linux-agent-host.md "The drain before a
 * restart"): running turns, then a gate, a release, a landing or a publish, each up to its minutes. Drawn only on a
 * computer that drains before its updates (the box: `applies`); a Docket from before the drain has no rows.
 */
function DrainRows({ host, rows, manage }: { host: Host; rows: "here" | "pc"; manage: boolean }) {
  const drain = useComputerRead<DrainSettings>(host, "drain.settings");
  if ((drain.value === undefined && lacksMethod(drain.error)) || drain.value?.applies === false) return null;
  const field: SkeletonRow = { control: "number", controlClassName: manage ? FIELD_BONE : undefined };
  return (
    <SectionRead read={drain} computer={host.environmentId} rows={[field, field]}>
      {(value) => (
        <>
          <DrainRow host={host} id={`${rows}.drainWindow`} field="windowMinutes" label="Let threads finish before an update" min={0} max={DRAIN_WINDOW_MAX_MIN} settings={value} onSettings={drain.set} manage={manage} />
          <DrainRow host={host} id={`${rows}.drainCeiling`} field="ceilingMinutes" label="Wait for a gate or a release before an update" min={1} max={DRAIN_CEILING_MAX_MIN} settings={value} onSettings={drain.set} manage={manage} />
        </>
      )}
    </SectionRead>
  );
}

function DrainRow({
  host,
  id,
  field,
  label,
  min,
  max,
  settings,
  onSettings,
  manage,
}: {
  host: Host;
  id: string;
  field: "windowMinutes" | "ceilingMinutes";
  label: string;
  min: number;
  max: number;
  settings: DrainSettings;
  onSettings: (s: DrainSettings) => void;
  manage: boolean;
}) {
  const saved = useSaved();
  const value = settings[field];
  return (
    <SettingRow id={id} saved={saved}>
      {manage ? (
        <CommitField
          kind="int"
          aria-label={label}
          value={value}
          min={min}
          max={max}
          onCommit={(next) => (next === null ? undefined : saved.run(async () => onSettings(await host.request<DrainSettings>("drain.settings.set", { [field]: next }))))}
        />
      ) : (
        <ValueWords className="tabular-nums">{`${value} min`}</ValueWords>
      )}
      {manage ? <Unit>min</Unit> : null}
    </SettingRow>
  );
}
