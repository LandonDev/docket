import { useEffect, useRef, useState } from "react";
import type { WorkspaceWorkSettings } from "@shared/work";
import { ErrorLine } from "../../../chrome/ConfirmDialog";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Switch } from "../../../components/ui/switch";
import { registry } from "../../../lib/connection";
import { useLinkMay } from "../../../lib/linkMayCore";
import type { SettingEntry } from "../../../lib/settings/map";
import { SaveMark } from "../../../surfaces/settings/parts/SaveMark";
import { useSaved } from "../../../surfaces/settings/parts/useSaved";

type Home = { environmentId: string; workspaceId: string };
type Props = Home & {
  setting: SettingEntry;
  /** What it does when on, under its name. */
  line: string;
  read(settings: WorkspaceWorkSettings | null | undefined): boolean;
  patch(on: boolean): Partial<WorkspaceWorkSettings>;
  /** The home said, or took, this value. */
  onValue?(on: boolean): void;
};

function homeLink(env: string) {
  const link = registry.link(env);
  if (!link?.connected) throw new Error("Workspace offline");
  return link;
}

/**
 * One switch of a job, read and set on the job's home (`work.workspace.get`, `.set`), which takes it from his press
 * alone. Drawn only where this window's key may set it.
 */
export function JobSwitch(props: Props) {
  const may = useLinkMay(props.environmentId, "work.workspace.set");
  return may ? <Row {...props} /> : null;
}

function Row({ environmentId, workspaceId, setting, line, read, patch, onValue }: Props) {
  const latest = useRef({ read, onValue });
  useEffect(() => { latest.current = { read, onValue }; });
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
        const value = latest.current.read(s);
        set(value);
        latest.current.onValue?.(value);
      }, () => { if (current) fail(true); });
    return () => { current = false; };
  }, [environmentId, workspaceId, attempt]);

  async function change(next: boolean) {
    const was = on;
    set(next);
    const ok = await saved.run(async () => {
      const result = await homeLink(environmentId).request<WorkspaceWorkSettings>(
        "work.workspace.set", { workspaceId, patch: patch(next) }, { retry: false });
      return read(result) === next;
    });
    if (ok) onValue?.(next);
    else set(was);
  }

  const { id, title } = setting;
  return (
    <section data-setting={id} aria-label={title} className="min-w-0 shrink-0">
      {failed ? (
        <div className="flex min-h-9 items-center justify-between gap-2">
          <span className="grid min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span>{title}</span>
            <span role="alert" className="text-xs text-muted-foreground">Couldn’t read this setting</span>
          </span>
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
              <span className="text-xs text-muted-foreground">{line}</span>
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
