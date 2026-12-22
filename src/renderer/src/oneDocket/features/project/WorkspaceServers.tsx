import { useEffect, useId, useState } from "react";
import type { OwnServer, ToolProposal, WorkspaceServer } from "@shared/contract-work-outbox";
import type { ToolRule } from "@shared/addons";
import { addonTitle } from "@shared/addonNames";
import { ConfirmDialog, DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { useSaved } from "../../../surfaces/settings/parts/useSaved";
import { SaveMark } from "../../../surfaces/settings/parts/SaveMark";
import { ListFilter, useListFilter } from "../../../surfaces/settings/parts/ListFilter";
import { ModalBody, ModalPanel, useClosingDialog } from "../../../chrome/Modal";
import { PageRow } from "../../../components/page";
import { Dialog } from "../../../components/ui/dialog";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Switch } from "../../../components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../components/ui/select";
import { registry } from "../../../lib/connection";
import { useLinkMay } from "../../../lib/linkMayCore";
import { PROJECT_SERVERS } from "../../../lib/settings/map";

type Home = { environmentId: string; workspaceId: string };
/** One list: an add-on with its tools' rules, or one of his own servers, which has none here. */
type Row = { key: string; title: string; addon: WorkspaceServer; own?: undefined } | { key: string; title: string; own: OwnServer; addon?: undefined };
type Listed = { rows: Row[]; fenced: boolean; hold: boolean };
type OwnAnswer = { own: OwnServer[]; fenced: boolean; hold: boolean };
const FENCE = "Fence this workspace’s threads";
const HOLD = "Hold sends from my own servers";
const byTitle = (a: Row, b: Row) => a.title.localeCompare(b.title);
const ownRow = (own: OwnServer): Row => ({ key: "own:" + own.name, title: addonTitle(own.name), own });
const labels = { runs: "Runs", held: "Held", off: "Off" };
const options = Object.entries(labels).map(([value, label]) => ({ value, label }));

function homeLink(env: string) {
  const link = registry.link(env);
  if (!link?.connected) throw new Error("Workspace offline");
  return link;
}

export function WorkspaceServers(home: Home) {
  const may = useLinkMay(home.environmentId, "work.addons.list");
  return may ? <ServerList {...home} /> : null;
}

async function requestAccess(environmentId: string, workspaceId: string, addonId: string, granted: boolean) {
  const result = await homeLink(environmentId).request<{ granted: boolean }>(
    granted ? "work.addons.grant" : "work.addons.revoke",
    { workspaceId, addonId },
    { retry: false },
  );
  return result.granted === granted;
}

function ServerList({ environmentId, workspaceId }: Home) {
  const [listed, set] = useState<Listed>();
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
        <Bones label="Loading servers">
          <div className="py-2">Task tracker</div>
          <div className="py-2">Team chat</div>
        </Bones>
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
                      environmentId={environmentId}
                      workspaceId={workspaceId}
                      answered={answered}
                    />
                  ),
                )}
              </ul>
              {/* Not in a fenced workspace: none of them load there, and their switches say so. */}
              {!listed.fenced && listed.rows.some((row) => row.own) && (
                <p className="pt-2 text-xs text-muted-foreground">My own servers load in Claude Code and Codex threads, with the thread’s access.</p>
              )}
            </>
          )}
          <div className="mt-3">
            <SettingRow
              title={HOLD}
              detail="While on, Codex threads load none of them"
              on={!listed.fenced && listed.hold}
              disabled={listed.fenced}
              press={(next) => setServers(environmentId, workspaceId, { hold: next })}
              took={(answer, next) => answer.hold === next}
              answered={answered}
            />
            <SettingRow
              title={FENCE}
              detail="Only add-ons granted here load"
              on={listed.fenced}
              press={(next) => setServers(environmentId, workspaceId, { fence: next })}
              took={(answer, next) => answer.fenced === next}
              answered={(answer) => {
                answered(answer);
                // Which add-ons stand changes with the fence: read them again.
                reload((n) => n + 1);
              }}
            />
          </div>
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

function details(row: WorkspaceServer) {
  const status =
    !row.enabled || row.state === "off"
      ? "Off"
      : row.state === "failed"
        ? "Not responding"
        : row.state === "starting"
          ? "Connecting…"
          : row.state === "other-platform"
            ? "Unavailable on this computer"
            : row.state === "needs-grant"
              ? "Needs sign-in or key"
              : row.tools.length === 0
                ? "No tools listed"
                : row.tools.length + (row.tools.length === 1 ? " tool" : " tools");
  const scope = row.forWork ? "All jobs" : row.workspaceId ? "This workspace only" : null;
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
  // The workspace's own server is always its own. One marked for every job has a switch here too, but in a fenced workspace, where the mark alone decides.
  const fixed = !!row.workspaceId || (row.forWork && fenced);
  const name = addonTitle(row.name);
  const detail = details(row);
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
          checked={fixed || (pending ?? row.granted)}
          disabled={fixed || (!row.enabled && !row.granted)}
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
  environmentId,
  workspaceId,
  answered,
}: Home & {
  row: OwnServer;
  title: string;
  fenced: boolean;
  answered(answer: OwnAnswer): void;
}) {
  const feedback = useSaved();
  const saving = feedback.state === "saving" || feedback.state === "slow";
  const [pending, setPending] = useState<boolean>();
  const detailId = useId();
  // A line only for what stands in its way: how his own servers run is said once, at the switch that changes it.
  const detail = row.held
    ? "Not started on this computer"
    : row.signIn === "all"
      ? "Needs sign-in"
      : row.signIn === "codex-here"
        ? "Signed out in Codex threads here"
        : row.signIn
          ? "Needs sign-in in " + (row.signIn === "codex" ? "Codex" : "Claude Code")
          : // Set up in one app alone: a thread of the other has no such server.
            row.apps?.length === 1
            ? (row.apps[0] === "codex" ? "Codex" : "Claude Code") + " threads only"
            : null;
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
          checked={!fenced && (pending ?? row.on)}
          disabled={fenced}
          aria-busy={saving}
          onCheckedChange={(next) => void change(next)}
        />
      </PageRow>
    </li>
  );
}

/** One of the workspace's own switches under the list: its name, at most one line, and the home's answer. */
function SettingRow({
  title,
  detail,
  on,
  disabled = false,
  press,
  took,
  answered,
}: {
  title: string;
  detail?: string;
  on: boolean;
  disabled?: boolean;
  press(next: boolean): Promise<OwnAnswer>;
  took(answer: OwnAnswer, next: boolean): boolean;
  answered(answer: OwnAnswer): void;
}) {
  const feedback = useSaved();
  const saving = feedback.state === "saving" || feedback.state === "slow";
  const [pending, setPending] = useState<boolean>();
  const detailId = useId();
  async function change(next: boolean) {
    if (saving) return;
    setPending(next);
    await feedback.run(async () => {
      const answer = await press(next);
      if (!Array.isArray(answer?.own) || !took(answer, next)) return false;
      answered(answer);
      return true;
    });
    setPending(undefined);
  }
  return (
    <PageRow
      title={title}
      description={detail ? <span id={detailId}>{detail}</span> : undefined}
      error={feedback.error && <span role="alert">{feedback.error}</span>}
    >
      <SaveMark state={feedback.state} />
      <Switch
        aria-label={title}
        aria-describedby={detail ? detailId : undefined}
        checked={pending ?? on}
        disabled={disabled}
        aria-busy={saving}
        onCheckedChange={(next) => void change(next)}
      />
    </PageRow>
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
                : "Other workspaces will share these rules if you grant them access."}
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
                    <p title={t.tool}>{t.words}</p>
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
