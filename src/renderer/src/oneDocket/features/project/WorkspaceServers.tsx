import { useEffect, useState } from "react";
import type { ToolProposal, WorkspaceServer } from "@shared/contract-work-outbox";
import type { ToolRule } from "@shared/addons";
import { addonTitle } from "@shared/addonNames";
import { ChevronRight } from "../../../chrome/icons";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Switch } from "../../../components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../components/ui/select";
import { registry } from "../../../lib/connection";
import { useLinkMay } from "../../../lib/linkMay";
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
  const [busy, wait] = useState<string>();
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

  async function change(addonId: string, granted: boolean) {
    wait(addonId);
    const confirmed = await requestAccess(environmentId, workspaceId, addonId, granted).catch(() => false);
    if (confirmed) set((rows) => rows?.map((row) => (row.addonId === addonId ? { ...row, granted } : row)));
    else fail(true);
    wait(undefined);
  }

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
        <ul className="divide-y divide-border">
          {servers.map((row) => {
            const fixed = row.forWork || !!row.workspaceId;
            const name = addonTitle(row.name);
            const detail = !row.enabled
              ? "Disabled in Add-ons"
              : row.forWork
                ? "All jobs"
                : row.workspaceId
                  ? "This workspace only"
                  : busy === row.addonId
                    ? "Saving…"
                    : null;
            return (
              <li key={row.addonId} className="py-1">
                <div className="flex min-h-8 items-center gap-3 pr-2">
                  <Button
                    variant="ghost"
                    aria-label={name + " tools"}
                    className="-ml-2 h-auto min-w-0 flex-1 justify-start gap-2 px-2 py-1 text-left"
                    disabled={!!busy}
                    onClick={() => edit(row)}
                  >
                    <ChevronRight className="size-3.5 text-muted-foreground" />
                    <span className="grid min-w-0">
                      <span className="truncate">{name}</span>
                      {detail && <span className="truncate text-xs font-normal text-muted-foreground">{detail}</span>}
                    </span>
                  </Button>
                  <Switch
                    aria-label={"Allow " + name}
                    checked={fixed || row.granted}
                    disabled={fixed || !!busy || (!row.enabled && !row.granted)}
                    onCheckedChange={(on) => void change(row.addonId, on)}
                  />
                </div>
                {(fixed || row.granted) && row.enabled && (
                  <ul className="pb-1 pl-6 pr-2 text-[13px]">
                    {row.tools.slice(0, 3).map((tool) => (
                      <li key={tool.tool} className="flex min-h-7 items-center justify-between gap-3">
                        <span className="truncate">{tool.words}</span>
                        <span className="text-muted-foreground">{labels[tool.rule ?? tool.suggested]}</span>
                      </li>
                    ))}
                    {row.tools.length > 3 && (
                      <li>
                        <Button variant="ghost" size="sm" className="-ml-2.5" disabled={!!busy} onClick={() => edit(row)}>
                          All {row.tools.length} tools
                        </Button>
                      </li>
                    )}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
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
  const [query, search] = useState("");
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
      saved();
    } catch {
      fail("Couldn’t save these rules. Check the server and try again.");
    }
    wait(undefined);
  }
  const needle = query.trim().toLowerCase();
  const rows = server.tools.filter((t) => (t.words + " " + t.tool).toLowerCase().includes(needle));
  if (history) rows.sort((a, b) => (history.get(b.tool)?.calls ?? 0) - (history.get(a.tool)?.calls ?? 0));
  const proposed = server.tools.filter((t) => !t.rule && !draft.has(t.tool) && history?.has(t.tool));
  return (
    <Modal
      title={addonTitle(server.name) + " tools"}
      onClose={close}
      busy={busy === "save"}
      size="md"
      className="max-h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] sm:max-w-[520px]"
    >
      <ModalBody className="min-h-0 gap-3 text-[13px]">
        {!server.workspaceId && (
          <p className="text-muted-foreground">These rules apply to every workspace that uses this server on this home.</p>
        )}
        {server.tools.length > 8 && (
          <Input type="search" aria-label="Find a tool" placeholder="Find a tool" value={query} onChange={(e) => search(e.target.value)} />
        )}
        <div className="min-h-0 overflow-x-hidden overflow-y-auto">
          {!rows.length && (
            <p className="py-3 text-muted-foreground">{needle ? "No matching tools." : "This server hasn’t listed any tools."}</p>
          )}
          {rows.map((t) => {
            const suggestion = history?.get(t.tool);
            return (
              <div key={t.tool} className="flex min-h-11 items-center justify-between gap-3 border-b border-border py-1.5 last:border-0">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p>{t.words}</p>
                  {t.words !== t.tool && <p className="text-xs text-muted-foreground">{t.tool}</p>}
                  {suggestion && (
                    <p className="text-xs tabular-nums text-muted-foreground">
                      {suggestion.calls} {suggestion.calls === 1 ? "call" : "calls"} · Suggested {labels[suggestion.proposed]}
                    </p>
                  )}
                </div>
                <Select
                  items={options}
                  value={draft.get(t.tool) ?? t.rule ?? t.suggested}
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
                    <SelectValue />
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
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          {!history ? (
            <Button size="sm" variant="secondary" disabled={!!busy || !server.tools.length} onClick={() => void propose()}>
              {busy === "history" ? "Reading calls…" : "Suggest from last 60 days"}
            </Button>
          ) : proposed.length ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={!!busy}
              onClick={() => {
                const next = new Map(draft);
                for (const t of proposed) if (!next.has(t.tool)) next.set(t.tool, history.get(t.tool)!.proposed);
                set(next);
              }}
            >
              Use suggestions
            </Button>
          ) : (
            <span className="text-muted-foreground">Last 60 days</span>
          )}
          <Button size="sm" disabled={!draft.size || !!busy} onClick={() => void save()}>
            {busy === "save" ? "Saving…" : "Save rules"}
          </Button>
        </div>
      </ModalBody>
    </Modal>
  );
}
