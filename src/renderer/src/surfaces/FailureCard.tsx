import { errorLine } from "../lib/errorLine";
import { Fragment, useEffect, useState, type ReactElement, type ReactNode } from "react";
import type { Failure } from "@server/shared/events";
import { SERVICE_OF, isPickedProvider } from "@server/shared/accounts";
import { supportsContext1m } from "@server/shared/catalog";
import { AccountsPopover } from "../chrome/AccountsPopover";
import { LOCAL_ENVIRONMENT_ID, registry } from "../lib/connection/registry";
import { useHostHeld } from "../lib/connection/degraded";
import { HeldTip } from "../components/heldTip";
import { useLinkMay } from "../lib/linkMayCore";
import { defineChunk } from "../lib/lazyChunk";
import { scopeOf, shortName } from "../lib/accountScope";
import {
  failureActions,
  failureNote,
  type FailureAction,
  type FailureActionContext,
  type FailureActionId,
} from "../lib/failureActions";
import { requestModelPicker } from "../lib/modelPickerSignal";
import { continueSession, reasoningOf, rerouteSession, tune } from "../lib/tcserver/commands";
import { nativeModelId } from "../lib/models";
import { useSessionMeta } from "../lib/tcserver/store";
import { useProjects, useWorkspaces } from "../lib/tcserver/workspaces";
import { useSlowClock } from "../lib/turnClock";
import { useAccounts } from "../stores/accounts";
import { shell } from "../stores/shell";
import { isWebMode } from "../lib/nativeWeb";
import { BusyLabel, Button } from "../components/ui/button";
import { StatusMark } from "../components/ui/status";

/**
 * The row a failed turn ends on, with the host's verdict: one line naming
 * what happened and the account, one line with the likely cause, and up to
 * three actions that fit the kind (lib/failureActions.ts), Retry last. The
 * words come from main (failureKind.ts); nothing here parses an error.
 */

/** What an action is doing, printed after the buttons until the thread moves. */
export interface FailureCardState {
  /** The action in flight, if any. */
  pending: FailureActionId | null;
  /** One line about the last action's outcome (where the thread landed, a refusal). */
  outcome: string | null;
}

/** The actions that ask the thread's host; signing in and the Accounts page are this computer's own. */
const HOST_ACTIONS: ReadonlySet<FailureActionId> = new Set(["retry", "compact-retry", "route", "pick-model", "use-1m", "pick-account"]);

export function FailureCardView({
  failure,
  actions,
  note,
  state,
  onAction,
  busy,
  renderAction,
  held = null,
}: {
  failure: Failure;
  actions: FailureAction[];
  note: string | null;
  state: FailureCardState;
  onAction: (id: FailureActionId) => void;
  /** The thread is working again: the buttons rest while the card is on its way out. */
  busy?: boolean;
  /** Wraps an action's button (Pick another account in its accounts popover). */
  renderAction?: (id: FailureActionId, button: ReactElement) => ReactNode;
  /** The host away (D5): the actions that go to it are held, this their tooltip. */
  held?: string | null;
}) {
  const pendingLabel = (id: FailureActionId): string => {
    switch (id) {
      case "retry":
        return "Retrying…";
      case "route":
        return "Routing…";
      case "pick-account":
        return "Switching…";
      case "sign-in":
        return "Signing in…";
      case "compact-retry":
        return "Compacting…";
      case "pick-model":
      case "use-1m":
        return "Continuing…";
      default:
        return "";
    }
  };
  return (
    <div
      role="alert"
      data-failure-kind={failure.kind}
      className="min-w-0 rounded-lg border border-border bg-card p-3 font-sans"
    >
      <div className="flex min-w-0 items-start gap-2">
        <span className="flex h-5 shrink-0 items-center">
          <StatusMark state="failed" word={false} />
        </span>
        <span className="min-w-0 break-words text-[13px] font-medium leading-5 text-foreground">{failure.summary}</span>
      </div>
      <div className="min-w-0 pl-5.5">
        <p className="mt-0.5 min-w-0 break-words text-[13px] leading-5 text-muted-foreground">{failure.cause}</p>
        {note ? <p className="mt-1 min-w-0 break-words text-xs text-muted-foreground">{note}</p> : null}
        {actions.length > 0 ? (
          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
            {actions.map((action, i) => {
              const pending = state.pending === action.id;
              const waits = held && HOST_ACTIONS.has(action.id) ? held : null;
              const button = (
                <Button
                  key={action.id}
                  size="sm"
                  variant={i === 0 ? "default" : "secondary"}
                  data-failure-action={action.id}
                  disabled={busy || state.pending !== null || !!waits}
                  onClick={() => onAction(action.id)}
                >
                  <BusyLabel busy={pending} label={action.label} busyLabel={pendingLabel(action.id) || action.label} />
                </Button>
              );
              if (waits) return <HeldTip key={action.id} held={waits}>{button}</HeldTip>;
              const wrapped = renderAction?.(action.id, button);
              return wrapped ? <Fragment key={action.id}>{wrapped}</Fragment> : button;
            })}
          </div>
        ) : null}
        {state.outcome ? (
          <p className="mt-2 min-w-0 break-words text-xs text-muted-foreground" aria-live="polite">
            {state.outcome}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Antigravity's Google sign-in, opened on the thread's computer by Sign in (docs/agents/antigravity.md "Sign-in and sign-out"). */
const googleSignIn = defineChunk("antigravity-sign-in", () => import("../aliax/views/GoogleSignInDialog"));
const GoogleSignInDialog = googleSignIn.surface("GoogleSignInDialog");

/** Whether this window can open the Aliax sign-in for a thread's host: the
 *  thread lives on this machine and the desktop app's bridge is here. */
export function canSignInHere(environmentId: string | null | undefined): boolean {
  return environmentId === LOCAL_ENVIRONMENT_ID && typeof window !== "undefined" && !!window.aliax;
}

export function FailureCard({
  sessionId,
  failure,
  canRetry = true,
  busy,
}: {
  sessionId: string;
  failure: Failure;
  /** The host can continue the work from this row; without it Retry would do nothing and is left out. */
  canRetry?: boolean;
  busy?: boolean;
}) {
  const meta = useSessionMeta(sessionId);
  const environmentId = meta?.environmentId ?? LOCAL_ENVIRONMENT_ID;
  const held = useHostHeld(environmentId);
  // A key that may not continue the thread is offered none of the actions that go to its host (D5).
  const mayContinue = useLinkMay(environmentId, "session.continue");
  const provider = meta?.provider ?? "claude";
  const antigravity = provider === "antigravity";
  const maySignInGoogle = useLinkMay(environmentId, "antigravity.signIn.start");
  // The thread's account row is `<slot>@<host>`; agy's folder goes by the slot.
  const googleSlot = failure.account?.replace(/@env_[^@]*$/, "");
  const latest = canRetry && meta?.failure?.kind === failure.kind && meta.failure.account === failure.account
    ? meta.failure
    : failure;
  const ctx: FailureActionContext = {
    provider,
    model: meta?.model ?? null,
    signInHere: antigravity ? maySignInGoogle && !!googleSlot : canSignInHere(environmentId),
    offers1m: !!meta?.model && !meta.context1m && supportsContext1m(provider, nativeModelId(meta.model)),
    ...(latest.roomElsewhere === undefined ? {} : { roomElsewhere: latest.roomElsewhere }),
  };
  // These continue the work, which only a host that can continue does.
  const actions = failureActions(failure.kind, ctx)
    .filter((a) => canRetry || (a.id !== "retry" && a.id !== "compact-retry" && a.id !== "pick-model" && a.id !== "use-1m"))
    .filter((a) => mayContinue || !HOST_ACTIONS.has(a.id));
  const note = failureNote(failure.kind, ctx);
  const [state, setState] = useState<FailureCardState>({ pending: null, outcome: null });
  const [picking, setPicking] = useState(false);
  // Antigravity's sign-in dialog: null until first opened, then kept so its close plays.
  const [google, setGoogle] = useState<boolean | null>(null);
  const { snapshot } = useAccounts(environmentId);
  const projects = useProjects();
  const workspaces = useWorkspaces();
  const now = useSlowClock(picking);
  const scope = scopeOf(meta, projects, workspaces);
  const accounts = scope ? snapshot.providers[scope.provider] : null;

  // The thread is working again: whatever was pending has landed.
  useEffect(() => {
    if (busy) setState((s) => (s.pending ? { pending: null, outcome: s.outcome } : s));
  }, [busy]);

  const settle = (outcome: string | null) => setState({ pending: null, outcome });

  // His pick of another Google account (docs/agents/antigravity.md "Holding and switching"): it holds from the next start, which the continue is.
  const pickGoogle = antigravity && scope && !scope.inherited
    ? (name: string) => {
        setPicking(false);
        setState({ pending: "pick-account", outcome: null });
        void rerouteSession(sessionId, name)
          .then(() => {
            const profile = accounts?.profiles.find((p) => p.name === name);
            setState({ pending: "retry", outcome: `Now on ${profile ? shortName(profile) : name}` });
            return continueSession(sessionId).catch((err: unknown) => settle(errorLine(err)));
          })
          .catch((err: unknown) => settle(errorLine(err)));
      }
    : undefined;

  const onAction = (id: FailureActionId) => {
    switch (id) {
      case "retry":
        setState({ pending: "retry", outcome: null });
        void continueSession(sessionId).catch((err: unknown) => settle(errorLine(err)));
        return;
      case "compact-retry":
        // The host compacts the restarted thread, then sends the continue behind it.
        setState({ pending: "compact-retry", outcome: null });
        void continueSession(sessionId, { compact: true }).catch((err: unknown) => settle(errorLine(err)));
        return;
      case "route":
        setState({ pending: "route", outcome: null });
        void rerouteSession(sessionId)
          .then(({ account, moved }) => {
            if (!moved) {
              settle("No other account has room right now.");
              return;
            }
            setState({ pending: "retry", outcome: account ? `Now on ${account}` : null });
            return continueSession(sessionId).catch((err: unknown) => settle(errorLine(err)));
          })
          .catch((err: unknown) => settle(errorLine(err)));
        return;
      case "pick-account":
        // With accounts the button is the accounts popover's trigger.
        if (!scope || !accounts || accounts.profiles.length === 0) settle("No saved accounts on this host.");
        return;
      case "sign-in": {
        if (antigravity) {
          setGoogle(true);
          return;
        }
        if (!window.aliax || !isPickedProvider(provider)) return;
        setState({ pending: "sign-in", outcome: null });
        void window.aliax
          .loginStart(SERVICE_OF[provider], failure.account ?? undefined)
          .then((result) => settle(result.ok ? "Signed in. Retry to pick the work back up." : errorLine(result.error)))
          .catch((err: unknown) => settle(errorLine(err)));
        return;
      }
      case "pick-model":
        // The composer's own change lands the pick (its state, session.tune); the continue then runs on it.
        requestModelPicker(sessionId, {
          onPick: ({ harness, model, settings }) => {
            setState({ pending: "pick-model", outcome: null });
            const reasoning = reasoningOf({ modelSettings: settings });
            void continueSession(sessionId, { provider: harness, model: nativeModelId(model), ...(reasoning ? { reasoning } : {}) }).catch(
              (err: unknown) => settle(errorLine(err)),
            );
          },
        });
        return;
      case "use-1m":
        // The window first (the handle reboots on it at the next turn start), then the continue that turn is.
        setState({ pending: "use-1m", outcome: null });
        void tune(sessionId, { context1m: true })
          .then(() => continueSession(sessionId))
          .catch((err: unknown) => settle(errorLine(err)));
        return;
      case "add-key":
      case "open-accounts":
        // A Meta key is added on the Accounts page (desktop only; the web page has no Aliax pages).
        if (isWebMode()) settle("Add the key in the desktop app's Settings → Accounts.");
        else shell.openAccountsPage("accounts");
        return;
    }
  };

  return (
    <>
      {google !== null && googleSlot ? (
        <GoogleSignInDialog
          open={google}
          onOpenChange={setGoogle}
          request={(method, params) => {
            // The thread's computer, as hostRpc's hostLink finds it (whose import would pull the full contract into first paint).
            const link = environmentId === LOCAL_ENVIRONMENT_ID || environmentId === registry.primaryEnvironmentId ? registry.primary() : registry.link(environmentId);
            return link ? link.request(method, params) : Promise.reject(new Error("This window is not linked to that computer."));
          }}
          account={{ slot: googleSlot, label: "Antigravity" }}
          onSignedIn={(account) => settle(`Signed in to ${account.label}. Retry to pick the work back up.`)}
        />
      ) : null}
      <FailureCardView
        failure={failure}
        actions={actions}
        note={note}
        state={state}
        onAction={onAction}
        busy={busy}
        held={held}
        renderAction={(id, button) =>
          id === "pick-account" && scope && accounts && accounts.profiles.length > 0 ? (
            <AccountsPopover
              trigger={button}
              open={picking}
              onOpenChange={setPicking}
              provider={scope.provider}
              accounts={accounts}
              scope={scope}
              now={now}
              onPick={pickGoogle}
            />
          ) : null
        }
      />
    </>
  );
}
