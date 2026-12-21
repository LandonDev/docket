import { useEffect, useId, useState } from "react";
import type { ToolProposal, WorkspaceServer } from "@shared/contract-work-outbox";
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
  const [servers, set] = useState<WorkspaceServer[]>();
  const [error, fail] = useState(false);
  const [revision, reload] = useState(0);
  const filter = useListFilter(servers ?? [], (row) => addonTitle(row.name) + " " + row.name);
  const [editing, edit] = useState<WorkspaceServer>();
  useEffect(() => {
    let current = true;
    async function read() {
      const result = await homeLink(environmentId).request<{ servers: WorkspaceServer[] }>(
        "work.addons.list",
        { workspaceId },
        { retry: false },
      );
      if (!Array.isArray(result?.servers)) throw new Error();
      if (current) set(result.servers);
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
      ) : !servers ? (
        <Bones label="Loading servers">
          <div className="py-2">Task tracker</div>
          <div className="py-2">Team chat</div>
        </Bones>
      ) : servers.length === 0 ? (
        <p className="text-muted-foreground">Add a server in Settings → Add-ons.</p>
      ) : (
        <>
          <ListFilter filter={filter} label="Find a server" />
          <ul className="divide-y divide-border">
            {filter.shown.map((row) => (
              <ServerRow
                key={row.addonId}
                row={row}
                environmentId={environmentId}
                workspaceId={workspaceId}
                edit={() => edit(row)}
                confirmed={(granted) => set((rows) => rows?.map((r) => (r.addonId === row.addonId ? { ...r, granted } : r)))}
              />
            ))}
          </ul>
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
  environmentId,
  workspaceId,
  edit,
  confirmed,
}: Home & {
  row: WorkspaceServer;
  edit(): void;
  confirmed(granted: boolean): void;
}) {
  const feedback = useSaved();
  const saving = feedback.state === "saving" || feedback.state === "slow";
  const [pending, setPending] = useState<boolean>();
  const fixed = row.forWork || !!row.workspaceId;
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
