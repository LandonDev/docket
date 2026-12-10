import { useState } from "react";
import { Button } from "../components/ui/button";
import { loadToast } from "../components/ui/toaster";
import { controlLabel, scopeOf, shortName } from "../lib/accountScope";
import { cn } from "../lib/cn";
import { LOCAL_ENVIRONMENT_ID } from "../lib/connection/registry";
import { rerouteSession } from "../lib/tcserver/commands";
import { useSessionMeta } from "../lib/tcserver/store";
import { useProjects, useWorkspaces } from "../lib/tcserver/workspaces";
import { useSlowClock } from "../lib/turnClock";
import { useAccounts } from "../stores/accounts";
import { AccountsPopover } from "./AccountsPopover";
import { ROW_CONTROL } from "./composerRow";

// Work's error table stays out of the rail's first paint (entryGraph.test.ts); outside the component, since the
// React Compiler refuses an import().
const sayError = (err: unknown): void =>
  void Promise.all([import("../lib/errorLine"), loadToast()]).then(([{ errorLine }, toast]) => toast.error(errorLine(err)));

/**
 * What a pick costs: each Google account is its own agy profile, so a thread moved to another one
 * starts a new agy session from its history (docs/agents/antigravity.md "Holding and switching").
 */
export const GOOGLE_PICK_COST = "Moving starts a new session from this thread's history.";
export const GOOGLE_SWITCH_COST = "Each moved thread starts a new session from its history.";

/**
 * An Antigravity thread's Google account, beside the model in the composer's
 * row: drawn only while its computer holds a second Google account, since one
 * leaves nothing to choose. It opens the account list; under no project or
 * workspace pin a row moves the thread there from its next start, the one way
 * a thread changes Google account unless he has turned on the switch
 * (docs/agents/antigravity.md "Holding and switching"). It gives way with the effort word.
 */
export function GoogleAccountControl({ sessionId }: { sessionId: string }) {
  const meta = useSessionMeta(sessionId);
  const { snapshot } = useAccounts(meta?.environmentId ?? LOCAL_ENVIRONMENT_ID);
  const projects = useProjects();
  const workspaces = useWorkspaces();
  const [open, setOpen] = useState(false);
  const now = useSlowClock(open);
  const scope = scopeOf(meta, projects, workspaces);
  const accounts = snapshot.providers.antigravity;
  if (scope?.provider !== "antigravity" || !accounts || accounts.profiles.length < 2) return null;
  const label = controlLabel(scope, accounts);
  if (!label) return null;

  const pick = scope.inherited
    ? undefined
    : (name: string) => {
        setOpen(false);
        if (name === scope.shown) return;
        const profile = accounts.profiles.find((p) => p.name === name);
        void rerouteSession(sessionId, name).then(
          () => void loadToast().then((toast) => toast.success(`Moves to ${profile ? shortName(profile) : name} at its next start`)),
          sayError,
        );
      };

  return (
    <AccountsPopover
      open={open}
      onOpenChange={setOpen}
      provider="antigravity"
      accounts={accounts}
      scope={scope}
      now={now}
      onPick={pick}
      hint={GOOGLE_PICK_COST}
      tip={{ label: "Google account" }}
      trigger={
        <Button
          variant="ghost"
          size="xs"
          aria-label={`Google account: ${label}`}
          className={cn("min-w-0 shrink px-2 @max-[23rem]/composer-bar:hidden", ROW_CONTROL)}
        >
          <span className="min-w-0 truncate">{label}</span>
        </Button>
      }
    />
  );
}
