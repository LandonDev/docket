import { useEffect, useId, useState } from "react";
import type { OwnServer, ToolProposal, WorkspaceServer } from "@shared/contract-work-outbox";
import type { ToolRule } from "@shared/addons";
import { addonTitle } from "@shared/addonNames";
import { ONE_KIND_WITHHELD } from "@shared/work/oneKind";
import { ConfirmDialog, DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { useSaved } from "../../../surfaces/settings/parts/useSaved";
import { SaveMark } from "../../../surfaces/settings/parts/SaveMark";
import { ListFilter, useListFilter } from "../../../surfaces/settings/parts/ListFilter";
import { ModalBody, ModalPanel, useClosingDialog } from "../../../chrome/Modal";
import { Tip } from "../../../components/tip";
import { PageRow, PageRowsSkeleton } from "../../../components/page";
import { Dialog } from "../../../components/ui/dialog";
import { Button } from "../../../components/ui/button";
import { Switch } from "../../../components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../components/ui/select";
import { registry } from "../../../lib/connection";
import { useLinkMay } from "../../../lib/linkMayCore";
import { PROJECT_FENCE_SERVERS, PROJECT_HOLD_SENDS, PROJECT_SERVERS } from "../../../lib/settings/map";
import { Row as JobSwitch, useTurnOff } from "./JobSwitches";

type Home = { environmentId: string; workspaceId: string };
/** One list: an add-on with its tools' rules, or one of his own servers, which has none here. */
type Row = { key: string; title: string; addon: WorkspaceServer; own?: undefined } | { key: string; title: string; own: OwnServer; addon?: undefined };
type Listed = { rows: Row[]; fenced: boolean; hold: boolean };
type OwnAnswer = { own: OwnServer[]; fenced: boolean; hold: boolean };
/** What a refused or half-heard press says. */
const NOT_SET = "This did not save. Try again.";
const byTitle = (a: Row, b: Row) => a.title.localeCompare(b.title);
const ownRow = (own: OwnServer): Row => ({ key: "own:" + own.name, title: addonTitle(own.name), own });
const labels = { runs: "Runs", held: "Held", off: "Off" };
const options = Object.entries(labels).map(([value, label]) => ({ value, label }));

function homeLink(env: string) {
  const link = registry.link(env);
  if (!link?.connected) throw new Error("Workspace offline");
  return link;
}

/** `name` as he knows the job, `sector` for the rules it keeps. */
export function WorkspaceServers(job: Home & { sector: string; name: string }) {
  const may = useLinkMay(job.environmentId, "work.addons.list");
  return may ? <ServerList {...job} /> : null;
}

async function requestAccess(environmentId: string, workspaceId: string, addonId: string, granted: boolean) {
  const result = await homeLink(environmentId).request<{ granted: boolean }>(
    granted ? "work.addons.grant" : "work.addons.revoke",
    { workspaceId, addonId },
    { retry: false },
  );
  return result.granted === granted;
}

function ServerList({ environmentId, workspaceId, sector, name }: Home & { sector: string; name: string }) {
  const [listed, set] = useState<Listed>();
  const turnOff = useTurnOff(PROJECT_FENCE_SERVERS, ONE_KIND_WITHHELD.includes(sector), `Your MCP servers, add-ons and agent settings then load in ${name}’s threads.${listed?.hold ? "" : " Sends from your servers go out without a press."}`);
  const [error, fail] = useState(false);
  const [revision, reload] = useState(0);
  const filter = useListFilter(listed?.rows ?? [], (row) => row.title + " " + (row.addon ? row.addon.name : row.own.name));
  const [editing, edit] = useState<WorkspaceServer>();
  /** His own servers as the home answered a press: the add-ons stay as they are. */
  const answered = (answer: OwnAnswer) =>
    set((now) => now && { fenced: answer.fenced, hold: answer.hold === true, rows: [...now.rows.filter((r) => r.addon), ...answer.own.map(ownRow)].sort(byTitle) });
  useEffect(() => {
    let current = true;
    async function read() {
      const result = await homeLink(environmentId).request<{ servers: WorkspaceServer[] } & Partial<OwnAnswer>>(
        "work.addons.list",
        { workspaceId },
        { retry: false },
      );
      if (!Array.isArray(result?.servers)) throw new Error();
      const addons = result.servers.map((addon): Row => ({ key: addon.addonId, title: addonTitle(addon.name), addon }));
      if (current) set({ fenced: result.fenced === true, hold: result.hold === true, rows: [...addons, ...(result.own ?? []).map(ownRow)].sort(byTitle) });
    }
    fail(false);
    void read().catch(() => {
      if (current) fail(true);
    });
    return () => {
      current = false;
    };
  }, [environmentId, workspaceId, revision]);

  return (
    <section data-setting={PROJECT_SERVERS.id} aria-label={PROJECT_SERVERS.title} className="min-w-0 shrink-0">
      <h3 className="mb-1 text-xs font-medium text-muted-foreground">{PROJECT_SERVERS.title}</h3>
      {error ? (
        <div className="flex items-center justify-between gap-2">
          <span role="alert">Couldn’t confirm server access.</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              set(undefined);
              reload((n) => n + 1);
            }}
          >
            Retry
          </Button>
        </div>
      ) : !listed ? (
        // The list's rows and the workspace's two switches under it: the sheet keeps its height when the answer lands.
        <PageRowsSkeleton rows={5} description control="switch" />
      ) : (
        <>
          {listed.rows.length === 0 ? (
            <p className="text-muted-foreground">Add a server in Settings → Add-ons.</p>
          ) : (
            <>
              <ListFilter filter={filter} label="Find a server" />
              <ul className="divide-y divide-border">
                {filter.shown.map((row) =>
                  row.addon ? (
                    <ServerRow
                      key={row.key}
                      row={row.addon}
                      fenced={listed.fenced}
                      environmentId={environmentId}
                      workspaceId={workspaceId}
                      edit={() => edit(row.addon)}
                      confirmed={(granted) =>
                        set((now) => now && { ...now, rows: now.rows.map((r) => (r.key === row.key && r.addon ? { ...r, addon: { ...r.addon, granted } } : r)) })
                      }
                    />
                  ) : (
                    <OwnServerRow
                      key={row.key}
                      row={row.own}
                      title={row.title}
                      fenced={listed.fenced}
                      hold={listed.hold}
                      namesake={listed.rows.some((other) => other.addon && other.title === row.title)}
                      environmentId={environmentId}
                      workspaceId={workspaceId}
                      answered={answered}
                    />
                  ),
                )}
              </ul>
              {/* Not in a fenced workspace: none of them load there, and their switches say so. With his hold on, a Codex thread loads none either: it cannot ask him. Muse Code and Antigravity get his servers from the host, with the sign-ins he made in Docket (addons/ownSignIn.ts); what it cannot pass on: drivers/harness/ownServers.ts. */}
              {!listed.fenced && listed.rows.some((row) => row.own) && (
                <p className="pt-2 text-xs text-muted-foreground">
                  Your MCP servers load with the thread’s access{listed.hold && ", but not in Codex"}. Muse Code and Antigravity take sign-ins from Settings → Add-ons and can’t use some servers.
                </p>
              )}
            </>
          )}
          {/* The sheet's other switches' own row and gap (JobSwitches.tsx). */}
          <div className="mt-3 grid gap-2">
            <JobSwitch
              setting={PROJECT_HOLD_SENDS}
              on={!listed.fenced && listed.hold}
              disabled={listed.fenced}
              line={(on) => (listed.fenced ? "None of them load here" : on ? "Each send waits for a press" : "Sends go out like any other call")}
              set={async (next) => {
                const answer = await setServers(environmentId, workspaceId, { hold: next });
                if (!Array.isArray(answer?.own) || answer.hold !== next) throw new Error(NOT_SET);
                answered(answer);
              }}
            />
            <JobSwitch
              setting={PROJECT_FENCE_SERVERS}
              on={listed.fenced}
              line={(on) => (on ? "Only add-ons switched on here load" : "Servers load unless switched off")}
              before={turnOff.before}
              set={async (next) => {
                const answer = await setServers(environmentId, workspaceId, { fence: next });
                if (!Array.isArray(answer?.own) || answer.fenced !== next) throw new Error(NOT_SET);
                answered(answer);
                // Which add-ons stand changes with the fence: read them again.
                reload((n) => n + 1);
              }}
            />
          </div>
          {turnOff.dialog}
        </>
      )}
      {editing && (
        <ToolRules
          server={editing}
          environmentId={environmentId}
          workspaceId={workspaceId}
          close={() => edit(undefined)}
          saved={() => {
            edit(undefined);
            reload((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}

function details(row: WorkspaceServer, fenced: boolean) {
  const status =
    !row.enabled || row.state === "off"
      ? "Off"
      : row.state === "failed"
        ? "Not responding"
        : row.state === "starting"
          ? "Connecting…"
          : row.state === "other-platform"
            ? "Unavailable where this workspace lives"
            : row.state === "needs-grant"
              ? "Needs sign-in or key"
              : row.tools.length === 0
                ? "No tools listed"
                : row.tools.length + (row.tools.length === 1 ? " tool" : " tools");
  // "All jobs" is said only where it decides: in a fenced workspace, on a row he left on there. Elsewhere the row's own switch does.
  const scope = row.forWork && fenced && row.granted ? "All jobs" : row.workspaceId ? "This workspace only" : null;
  const changed = row.tools.some((t) => t.changed) ? "Changed" : null;
  const waiting = row.waiting ? row.waiting + (row.waiting === 1 ? " call waiting" : " calls waiting") : null;
  return [status, scope, changed, waiting].filter(Boolean).join(" · ");
}

function ServerRow({
  row,
  fenced,
  environmentId,
  workspaceId,
  edit,
  confirmed,
}: Home & {
  row: WorkspaceServer;
  fenced: boolean;
  edit(): void;
  confirmed(granted: boolean): void;
}) {
  const feedback = useSaved();
  const saving = feedback.state === "saving" || feedback.state === "slow";
  const [pending, setPending] = useState<boolean>();
  // The workspace's own server is always its own.
  const fixed = !!row.workspaceId;
  const name = addonTitle(row.name);
  const detail = details(row, fenced);
  const detailId = useId();
  async function change(next: boolean) {
    if (saving) return;
    setPending(next);
    if (await feedback.run(() => requestAccess(environmentId, workspaceId, row.addonId, next))) confirmed(next);
    setPending(undefined);
  }
  return (
    <li>
      <PageRow
        title={<span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>}
        description={<span id={detailId}>{detail}</span>}
        onOpen={edit}
        openLabel={name + " tools, " + detail}
        error={feedback.error && <span role="alert">{feedback.error}</span>}
      >
        <SaveMark state={feedback.state} />
        <Switch
          aria-label={"Allow " + name}
          aria-describedby={detailId}
          // An add-on turned off in Settings loads nowhere: its switch here reads off and waits for that one.
          checked={row.enabled && (fixed || (pending ?? row.granted))}
          disabled={fixed || !row.enabled}
          aria-busy={saving}
          onCheckedChange={(next) => void change(next)}
        />
      </PageRow>
    </li>
  );
}

/** One press on the page: one of his own servers for this workspace, or the workspace's fence. The home answers his servers as they now stand. */
function setServers(environmentId: string, workspaceId: string, patch: { own: { name: string; on: boolean } } | { fence: boolean } | { hold: boolean }) {
  return homeLink(environmentId).request<OwnAnswer>("work.addons.set", { workspaceId, ...patch }, { retry: false });
}

function OwnServerRow({
  row,
  title,
  fenced,
  hold,
  namesake,
  environmentId,
  workspaceId,
  answered,
}: Home & {
  row: OwnServer;
  title: string;
  fenced: boolean;
  hold: boolean;
  /** An add-on in the list bears the same title. */
  namesake: boolean;
  answered(answer: OwnAnswer): void;
}) {
  const feedback = useSaved();
  const saving = feedback.state === "saving" || feedback.state === "slow";
  const [pending, setPending] = useState<boolean>();
  const detailId = useId();
  // Set up in one app alone: a thread of the other has no such server. Muse Code and Antigravity threads have both apps',
  // but for one Codex's file alone names while his hold is on (openServers.ts). A fenced workspace's threads have none.
  const alone = !fenced && row.apps?.length === 1 ? row.apps[0] : null;
  // His hold keeps every server from Codex: how it stands there says nothing then.
  const signIn = hold && (row.signIn === "codex" || row.signIn === "codex-here") ? null : row.signIn;
  // How it stands with Muse Code and Antigravity: a fenced workspace's threads there have none of his servers.
  const relay = fenced ? null : row.relay;
  // Every program that waits for his sign-in, in one line.
  const unsigned = [
    ...(signIn === "claude" ? ["Claude Code"] : signIn === "codex" ? ["Codex"] : []),
    ...(relay === "sign-in" ? ["Muse Code", "Antigravity"] : []),
  ];
  // A line only for what stands in its way: how his own servers run is said once, at the switch that changes it.
  const state = row.held
    ? row.held === "missing"
      ? "Not installed where this workspace lives"
      : row.held === "settings"
        ? "Not set to start where this workspace lives"
        : // An older home does not say which of the two it is.
          "Doesn’t start where this workspace lives"
    : hold && alone === "codex"
      ? "In no thread while sends are held"
      : signIn === "all"
        ? "Needs sign-in"
        : unsigned.length
          ? "Needs sign-in in " + new Intl.ListFormat("en-GB").format(unsigned)
          : signIn === "codex-here"
            ? "Signed out in Codex threads here"
            : row.failed
              ? "Not responding"
              : relay === "off"
                ? "Not in Muse Code or Antigravity while its add-on is off"
                : alone && !hold
                  ? "Not in " + (alone === "codex" ? "Claude Code" : "Codex") + " threads"
                  : null;
  // An add-on of the same name sits beside it in the list: this row says which of the two it is.
  const detail = namesake ? ["Your MCP server", state].filter(Boolean).join(" · ") : state;
  async function change(next: boolean) {
    if (saving) return;
    setPending(next);
    await feedback.run(async () => {
      const answer = await setServers(environmentId, workspaceId, { own: { name: row.name, on: next } });
      if (!Array.isArray(answer?.own)) return false;
      answered(answer);
      return answer.own.some((s) => s.name === row.name && s.on === next);
    });
    setPending(undefined);
  }
  return (
    <li>
      <PageRow
        title={<span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>}
        description={detail ? <span id={detailId}>{detail}</span> : undefined}
        error={feedback.error && <span role="alert">{feedback.error}</span>}
      >
        <SaveMark state={feedback.state} />
        <Switch
          aria-label={"Allow " + title}
          aria-describedby={detail ? detailId : undefined}
          // The switch is the workspace's on every computer; `held` is its home's alone, so the line says so and the switch stays his.
          checked={!fenced && (pending ?? row.on)}
          disabled={fenced}
          aria-busy={saving}
          onCheckedChange={(next) => void change(next)}
        />
      </PageRow>
    </li>
  );
}

function ToolRules({
  server,
  environmentId,
  workspaceId,
  close,
  saved,
}: Home & {
  server: WorkspaceServer;
  close(): void;
  saved(): void;
}) {
  const [draft, set] = useState<Map<string, ToolRule>>(new Map());
  const [history, show] = useState<Map<string, ToolProposal>>();
  const [busy, wait] = useState<"history" | "save">();
  const [error, fail] = useState("");
  const [discard, askDiscard] = useState(false);
  const { root, closeThen } = useClosingDialog(close, busy === "save");
  const addonId = server.addonId;
  async function propose() {
    wait("history");
    fail("");
    try {
      const result = await homeLink(environmentId).request<{ proposals: ToolProposal[] }>(
        "work.addons.propose",
        { workspaceId, addonId },
        { retry: false },
      );
      show(new Map(result.proposals.map((p) => [p.tool, p])));
    } catch {
      fail("Couldn’t read recent calls. Try again.");
    }
    wait(undefined);
  }
  async function save() {
    wait("save");
    fail("");
    try {
      await homeLink(environmentId).request("work.outbox.setRules", { addonId, rules: Object.fromEntries(draft) }, { retry: false });
      closeThen(saved);
      return;
    } catch {
      fail("Couldn’t save these rules. Check the server and try again.");
    }
    wait(undefined);
  }
  const filter = useListFilter(server.tools, (t) => t.words + " " + t.tool);
  const rows = [...filter.shown];
  if (history) rows.sort((a, b) => (history.get(b.tool)?.calls ?? 0) - (history.get(a.tool)?.calls ?? 0));
  const proposed = server.tools.filter((t) => !t.rule && !t.changed && !draft.has(t.tool) && history?.has(t.tool));
  const dismiss = () => {
    if (busy === "save" || discard) return;
    if (draft.size) askDiscard(true);
    else closeThen(close);
  };
  const start = !history ? (
    <Button
      variant="ghost"
      size="sm"
      disabled={!!busy || !server.tools.length}
      aria-label="Suggest from last 60 days"
      title="Suggest from last 60 days"
      onClick={() => void propose()}
    >
      {busy === "history" ? "Reading…" : "Suggest"}
    </Button>
  ) : proposed.length ? (
    <Button
      variant="ghost"
      size="sm"
      disabled={!!busy}
      onClick={() => {
        const next = new Map(draft);
        for (const t of proposed) next.set(t.tool, history!.get(t.tool)!.proposed);
        set(next);
      }}
    >
      Use suggestions
    </Button>
  ) : null;
  return (
    <Dialog {...root} onOpenChange={(open) => { if (!open) dismiss(); }}>
      <ModalPanel
        title={addonTitle(server.name) + " tools"}
        busy={busy === "save"}
        size="md"
        className="max-h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] sm:max-w-[520px]"
      >
        <ModalBody className="min-h-0 gap-3 text-[13px] [&>p]:shrink-0">
          {!server.workspaceId && (
            <p className="text-muted-foreground">
              {server.sharedWith.length
                ? "These rules also apply to " + new Intl.ListFormat("en").format(server.sharedWith) + "."
                : "No other workspace uses this server."}
            </p>
          )}
          {filter.offered && (
            <div className="shrink-0">
              <ListFilter filter={filter} label="Find a tool" />
            </div>
          )}
          <div className="min-h-0 overflow-x-hidden overflow-y-auto">
            {!server.tools.length && <p className="py-3 text-muted-foreground">This server hasn’t listed any tools.</p>}
            {rows.map((t) => {
              const suggestion = history?.get(t.tool);
              return (
                <div key={t.tool} className="flex min-h-11 items-center justify-between gap-3 border-b border-border py-1.5 last:border-0">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <Tip label={t.tool}><p>{t.words}</p></Tip>
                    {t.changed && <p className="text-xs text-muted-foreground">Changed · {labels[t.effective]} until reviewed</p>}
                    {suggestion && (
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {suggestion.calls} {suggestion.calls === 1 ? "call" : "calls"} · Suggested {labels[suggestion.proposed]}
                      </p>
                    )}
                  </div>
                  <Select
                    items={options}
                    value={draft.get(t.tool) ?? (t.changed ? null : t.effective)}
                    onValueChange={(value) => {
                      if (value !== "runs" && value !== "held" && value !== "off") return;
                      const next = new Map(draft);
                      if (value === t.rule) next.delete(t.tool);
                      else next.set(t.tool, value);
                      set(next);
                    }}
                    disabled={!!busy}
                  >
                    <SelectTrigger size="sm" aria-label={t.words} className="w-24 shrink-0">
                      <SelectValue placeholder={labels[t.effective]} />
                    </SelectTrigger>
                    <SelectContent>
                      {options.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              );
            })}
          </div>
          <ErrorLine error={error} />
        </ModalBody>
        <DialogFooter
          start={start}
          onCancel={dismiss}
          confirmLabel="Save rules"
          onConfirm={() => void save()}
          disabled={!draft.size}
          pending={busy === "save"}
          busy={busy === "history"}
        />
      </ModalPanel>
      {discard && (
        <ConfirmDialog
          title="Discard unsaved rules?"
          confirmLabel="Discard"
          keepLabel="Keep editing"
          danger
          onConfirm={() => {}}
          onDone={() => closeThen(close)}
          onCancel={() => askDiscard(false)}
        />
      )}
    </Dialog>
  );
}
