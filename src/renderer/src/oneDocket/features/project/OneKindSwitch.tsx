import { useEffect, useState } from "react";
import type { WorkspaceWorkSettings } from "@shared/work";
import { ErrorLine } from "../../../chrome/ConfirmDialog";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Switch } from "../../../components/ui/switch";
import { registry } from "../../../lib/connection";
import { useLinkMay } from "../../../lib/linkMayCore";
import { PROJECT_ONE_KIND } from "../../../lib/settings/map";
import { SaveMark } from "../../../surfaces/settings/parts/SaveMark";
import { useSaved } from "../../../surfaces/settings/parts/useSaved";
import type { JobKey } from "../../identity";
import { putOneKind } from "./oneKind";

/** `jobKey` names the job whose screens follow the flip (oneKind.ts). */
type Home = { environmentId: string; workspaceId: string; jobKey?: JobKey };

function homeLink(env: string) {
  const link = registry.link(env);
  if (!link?.connected) throw new Error("Workspace offline");
  return link;
}

/**
 * His flip for one kind of thread (docs/agents/workspace-links.md): a new thread of this job does work and code.
 * Read and set on the job's home (`work.workspace.get`, `.set`); the home takes it from his press alone. Drawn only
 * where this window's key may set it.
 */
export function OneKindSwitch(home: Home) {
  const may = useLinkMay(home.environmentId, "work.workspace.set");
  return may ? <OneKindRow {...home} /> : null;
}

function OneKindRow({ environmentId, workspaceId, jobKey }: Home) {
  const [on, set] = useState<boolean>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const saved = useSaved();
  useEffect(() => {
    let current = true;
    fail(false);
    homeLink(environmentId).request<WorkspaceWorkSettings>("work.workspace.get", { workspaceId }, { retry: false })
      .then(s => {
        if (!current) return;
        set(s?.oneKind === true);
        if (jobKey) putOneKind(jobKey, s?.oneKind === true);
      }, () => { if (current) fail(true); });
    return () => { current = false; };
  }, [environmentId, workspaceId, jobKey, attempt]);

  async function change(next: boolean) {
    const was = on;
    set(next);
    const ok = await saved.run(async () => {
      const result = await homeLink(environmentId).request<WorkspaceWorkSettings>(
        "work.workspace.set", { workspaceId, patch: { oneKind: next } }, { retry: false });
      return result?.oneKind === next;
    });
    if (ok && jobKey) putOneKind(jobKey, next);
    if (!ok) set(was);
  }

  const title = PROJECT_ONE_KIND.title;
  return (
    <section data-setting={PROJECT_ONE_KIND.id} aria-label={title} className="min-w-0 shrink-0">
      {failed ? (
        <div className="flex min-h-9 items-center justify-between gap-2">
          <span role="alert">Couldn’t read this setting.</span>
          <Button size="sm" variant="secondary" onClick={() => { set(undefined); retry(n => n + 1); }}>Retry</Button>
        </div>
      ) : on === undefined ? (
        <Bones label="Loading setting">
          <div className="py-2">{title}</div>
        </Bones>
      ) : (
        <>
          <div className="flex min-h-9 items-center gap-3">
            <span className="grid min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span>{title}</span>
              <span className="text-xs text-muted-foreground">New threads do work and code</span>
            </span>
            <SaveMark state={saved.state} />
            <Switch aria-label={title} checked={on} aria-busy={saved.state === "saving" || saved.state === "slow"}
              onCheckedChange={next => void change(next)} />
          </div>
          {saved.error && (
            <div role="alert">
              <ErrorLine error={saved.error} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
