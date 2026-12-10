import { registry, useEnvironments } from "../lib/connection";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { ServiceId } from "aliax-core/shared/types";
import { isRoutedProvider, PROVIDER_OF, SIGN_IN_NAME, type AccountProvider } from "@shared/accounts";
import type { StatsBundle, StatsStatus } from "@shared/aliaxStats";
import { CANCELLED, SIGN_IN_REFRESHED } from "@shared/signInWords";
import { Page, PageError } from "@renderer/components/page";
import { Alert, AlertAction, AlertDescription } from "@renderer/components/ui/alert";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import { Dialog } from "@renderer/components/ui/dialog";
import { ConfirmDialog, DialogFooter, ErrorLine } from "@renderer/chrome/ConfirmDialog";
import { ModalBody, ModalPanel } from "@renderer/chrome/Modal";
import { Spinner } from "@renderer/components/ui/spinner";
import { displayName } from "@aliax/lib/accounts";
import { compact } from "@aliax/lib/viz";
import { dayTime } from "@renderer/lib/duration";
import { Tip } from "@renderer/components/tip";
import { Region } from "@renderer/components/bones";
import { AccountsAtRest, AccountsView } from "@aliax/views/accounts";
import { AddKeyDialog } from "@aliax/views/AddKeyDialog";
import { GoogleSection } from "@aliax/views/GoogleSection";
import { GoogleSignInDialog } from "@aliax/views/GoogleSignInDialog";
import { EditAccountDialog } from "@aliax/views/edit-account-dialog";
import { googleReport, nextGoogleLabel, useGoogleAccounts } from "@aliax/lib/googleAccounts";
import type { AntigravityAccountView } from "@shared/contract-antigravity";
import { hostRequest } from "@renderer/surfaces/settings/parts/hostRpc";
import { StatsView } from "@aliax/views/stats";
import { useAliax } from "./useAliax";

type Result = { ok: boolean; error?: string; notes?: string[]; name?: string };

/** The account a Remove… asked about, held until the confirm's exit has played. */
type Removing = { serviceId: ServiceId; name: string; label: string; keyed: boolean };

/** An Antigravity account on a computer: a Google sign-in's (no account: a new one) or a sign-out's. */
type GoogleTarget = { environmentId: string; account?: AntigravityAccountView };

/** A sign-in under way: the service, the address it was started for, and the error that stopped it. */
type Login = { serviceId: ServiceId; hint?: string; error: string | null };

export function AccountsPage(): React.JSX.Element {
  const { views, error, usage, layout, headroom, refresh, snapshot } = useAliax();
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [login, setLogin] = useState<Login | null>(null);
  /** The key service whose Add key… dialog is open. */
  const [keyFor, setKeyFor] = useState<ServiceId | null>(null);
  const keyProvider = keyFor ? PROVIDER_OF[keyFor] : undefined;
  // The page, not the row, holds the Remove confirm: the refreshed list drops
  // the row before the confirm's exit plays.
  const [removing, setRemoving] = useState<Removing | null>(null);
  /** Start fresh's confirm, for a vault that will not open. */
  const [freshing, setFreshing] = useState(false);
  const google = useGoogleAccounts();
  // The dialog's computer is kept past its close, so its exit plays with its words.
  const [googleFor, setGoogleFor] = useState<GoogleTarget | null>(null);
  const [googleOpen, setGoogleOpen] = useState(false);
  const [signingOut, setSigningOut] = useState<Required<GoogleTarget> | null>(null);
  // Kept past the edit dialog's close, so its exit plays with its words.
  const [editingGoogle, setEditingGoogle] = useState<Required<GoogleTarget> | null>(null);
  const [googleEditOpen, setGoogleEditOpen] = useState(false);
  const googleHosts = google.hosts ?? [];
  const googleHost = googleHosts.find((h) => h.environmentId === googleFor?.environmentId);
  // Each sign-in attempt's number: an answer for an attempt the person cancelled says nothing.
  const attempt = useRef(0);
  // The hosts this machine shares accounts with: the snapshot's peers, named by the registry.
  const environments = useEnvironments();
  const peers = snapshot.peers ?? {};
  const peerList = useMemo(
    () => Object.entries(peers).map(([id, p]) => ({ id, name: environments.find((e) => e.id === id)?.name ?? p.name ?? id })),
    [peers, environments],
  );
  const localName = environments.find((e) => e.id === registry.primary().environmentId)?.name ?? "this machine";

  /** An account as its row names it (nickname, else address). */
  const labelOf = (serviceId: ServiceId, name: string): string => {
    const profile = views?.find((v) => v.id === serviceId)?.profiles.find((p) => p.name === name);
    return profile ? displayName(profile) : name;
  };

  const reload = async () => {
    setRefreshing(true);
    google.refresh();
    try {
      await refresh(true);
    } finally {
      setRefreshing(false);
    }
  };

  /**
   * A one-year token for one account, or for every Claude account at once:
   * minted in the main process, each row showing its own progress from the
   * snapshot; a sign-in window opens only for a row whose stored session has
   * lapsed.
   */
  const convert = async (name?: string) => {
    const result: Result = await window.aliax.convertStatic(name);
    const label = name ? labelOf("claude-code", name) : "";
    // The page's own words: one account by its name, every account by main's tally (a comma sentence,
    // on a failure too); main's other errors stay in its log. A closed sign-in says nothing.
    if (result.ok) toast.success(name ? `One-year token saved for ${label}` : (result.notes ?? []).join(", ") || "One-year tokens saved");
    else if (result.error !== CANCELLED) toast.error(name ? `Couldn't make a one-year token for ${label}` : result.notes?.length ? result.notes.join(", ") : "Couldn't make the one-year tokens");
    await refresh(true);
  };
  const local = () => registry.primary();
  const onSetHome = async (provider: AccountProvider, environmentId: string | null) => {
    await local().request("accounts.setHome", { provider, environmentId });
    await refresh(true);
  };
  const onSync = async (environmentId: string) => {
    await local().request("accounts.sync", { environmentId });
    await refresh(true);
  };

  /** One action, one toast; the key stays busy until the refreshed list lands, so a switch holds on until the new snapshot does.
   *  A failure is the page's own words (`failed`), never main's raw error. */
  const run = async (key: string, action: () => Promise<Result>, fallback: string, failed: string) => {
    setBusy(key);
    try {
      const result = await action();
      if (result.ok) toast.success(result.notes?.[0] ?? fallback);
      else toast.error(failed);
      await refresh(true);
    } finally {
      setBusy(null);
    }
  };

  /** Remove runs inside its confirm: a refusal is the confirm's red line and
   *  the dialog stays; once it lands the dialog closes and the toast says so. */
  const remove = async (serviceId: ServiceId, name: string) => {
    const result: Result = await window.aliax.remove(serviceId, name);
    if (!result.ok) throw new Error(result.error ?? "Something went wrong");
    toast.success(result.notes?.[0] ?? "Removed");
    await refresh(true);
  };

  const onUse = (serviceId: ServiceId, name: string) => run(`use:${serviceId}:${name}`, () => window.aliax.activate(serviceId, name), "Switched", `Couldn't switch to ${labelOf(serviceId, name)}`);

  /**
   * Adding never switches; the toast offers the switch. A hint pre-fills the
   * address so an expired account signs itself back in; re-signing the same
   * address refreshes the saved row in place. A closed window says nothing,
   * any other error is the dialog's one red line, never a toast.
   */
  const addAccount = async (serviceId: ServiceId, hint?: string) => {
    const n = ++attempt.current;
    setLogin({ serviceId, hint, error: null });
    const result: Result = await window.aliax.loginStart(serviceId, hint);
    if (n !== attempt.current) return;
    if (!result.ok) {
      if (result.error === CANCELLED) setLogin(null);
      // Claude's sign-in sends its own plain lines (shared/signInWords); a CLI's (Codex, Cursor) is raw, an exit
      // code or a path, so the dialog says it in plain words and the raw text stays in main's log.
      else setLogin({ serviceId, hint, error: serviceId === "claude-code" && result.error ? result.error : `Couldn't sign in to ${views?.find((v) => v.id === serviceId)?.name ?? "the account"}` });
      return;
    }
    setLogin(null);
    const notes = result.notes ?? [];
    const name = result.name;
    const rest = notes.filter((note) => note !== SIGN_IN_REFRESHED);
    if (name && notes.includes(SIGN_IN_REFRESHED)) toast.success(`Updated ${name}`, { description: rest[0] });
    else {
      toast.success(name ? `Added ${name}` : "Account added", {
        description: rest[0],
        action: name ? { label: "Switch to it", onClick: () => void onUse(serviceId, name) } : undefined,
      });
    }
    await refresh(true);
  };

  const closeLogin = () => {
    if (!login) return;
    attempt.current++;
    if (login.error === null) void window.aliax.loginCancel(login.serviceId);
    setLogin(null);
  };

  const loginName = views?.find((v) => v.id === login?.serviceId)?.name ?? "";

  return (
    <Page
      title="Accounts"
      width="table"
      actions={
        <Button variant="ghost" size="sm" disabled={refreshing} onClick={() => void reload()}>
          <BusyLabel busy={refreshing} label="Refresh" align="end" />
        </Button>
      }
    >
      {snapshot.vaultLock ? (
        <Alert variant="warning" className="mb-6">
          <AlertDescription>The vault on this computer does not open.</AlertDescription>
          <AlertAction>
            <Button size="xs" variant="outline" onClick={() => setFreshing(true)}>
              Start fresh
            </Button>
          </AlertAction>
        </Alert>
      ) : null}
      {snapshot.given?.paused ? (
        <Alert variant="warning" className="mb-6">
          <AlertDescription>
            Paused since {new Date(snapshot.given.since).toLocaleDateString(undefined, { month: "short", day: "numeric" })}, when {snapshot.given.giver} was last
            in touch
          </AlertDescription>
        </Alert>
      ) : null}
      {freshing ? (
        <ConfirmDialog
          title="Start fresh?"
          body="The old vault is set aside, not deleted, and you sign in to each account again."
          confirmLabel="Start fresh"
          onCancel={() => setFreshing(false)}
          onConfirm={async () => {
            const result: Result = await window.aliax.startFresh();
            if (!result.ok) throw new Error(result.error ?? "Something went wrong");
            await refresh(true);
          }}
          onDone={() => setFreshing(false)}
        />
      ) : null}
      {/* A failed read is one red line: in the bones' place before any list, over the rows it keeps after. Refresh, on
          the title line, is the page's one verb for the read, so the line offers no second one (as Stats' Reindex). */}
      {error !== null ? (
        <PageError>
          <Tip label={<span className="min-w-0 break-words">{error}</span>}>
            <span>Couldn't load accounts</span>
          </Tip>
        </PageError>
      ) : null}
      {/* The services' read: the page's sections drawn from a sample while it is out; a first read that failed is its red line alone. */}
      <Region loading={views === null && error === null} label="Loading accounts" bones={AccountsAtRest}>
        {views === null ? null : (
          <AccountsView
            views={views}
            usage={usage}
            layout={layout}
            headroom={headroom}
            busy={busy}
            homes={snapshot.homes ?? {}}
            peers={peers}
            environments={peerList}
            localName={localName}
            mint={snapshot.providers.claude.mint}
            onCapture={(id) => void run(`capture:${id}`, () => window.aliax.capture(id), "Saved", "Couldn't save the current account")}
            onAdd={(id) => void addAccount(id)}
            onAddKey={setKeyFor}
            onReauth={(id, email) => void addAccount(id, email)}
            onUse={(id, name) => void onUse(id, name)}
            onRemove={(serviceId, profile) => setRemoving({ serviceId, name: profile.name, label: displayName(profile), keyed: profile.kind === "key" })}
            onRefresh={() => void refresh(true)}
            onSetupToken={(_id, identity) => void convert(identity.name)}
            onConvertAll={() => void convert()}
            onSetHome={(provider, id) => void onSetHome(provider, id)}
            onSync={(id) => void onSync(id)}
            childReports={googleHosts.flatMap((h) => h.accounts.flatMap((a) => googleReport(h, a) ?? []))}
          >
            <GoogleSection
              hosts={googleHosts}
              onSignIn={(environmentId, account) => {
                setGoogleFor({ environmentId, account });
                setGoogleOpen(true);
              }}
              onSignOut={(environmentId, account) => setSigningOut({ environmentId, account })}
              onEdit={(environmentId, account) => {
                setEditingGoogle({ environmentId, account });
                setGoogleEditOpen(true);
              }}
            />
          </AccountsView>
        )}
      </Region>

      {removing ? (
        <ConfirmDialog
          title={`Remove ${removing.label}?`}
          body={removing.keyed ? "The key is deleted from every host. Adding it again brings it back." : "Its saved sign-in is deleted. Signing in again brings it back."}
          confirmLabel="Remove"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => remove(removing.serviceId, removing.name)}
          onDone={() => setRemoving(null)}
        />
      ) : null}

      {signingOut ? (
        <ConfirmDialog
          title={`Sign out of ${signingOut.account.label}?`}
          body="Its Google sign-in is deleted. Adding it again brings it back."
          confirmLabel="Sign out"
          danger
          onCancel={() => setSigningOut(null)}
          onConfirm={async () => {
            await hostRequest(signingOut.environmentId, "antigravity.signOut", { slot: signingOut.account.slot });
            toast.success(`Signed out of ${signingOut.account.label}`);
            google.refresh();
          }}
          onDone={() => setSigningOut(null)}
        />
      ) : null}

      {editingGoogle ? (
        <EditAccountDialog
          open={googleEditOpen}
          onOpenChange={setGoogleEditOpen}
          serviceId="antigravity"
          profile={{ name: editingGoogle.account.name, nickname: editingGoogle.account.label, color: editingGoogle.account.color, createdAt: 0, active: false }}
          // agy may give no email: the computer it is signed in on names it then.
          subtitle={editingGoogle.account.email ?? `On ${googleHosts.find((h) => h.environmentId === editingGoogle.environmentId)?.name ?? "its computer"}`}
          save={({ nickname, color }) => hostRequest(editingGoogle.environmentId, "antigravity.account.set", { slot: editingGoogle.account.slot, label: nickname, color })}
          onSaved={google.refresh}
        />
      ) : null}

      <GoogleSignInDialog
        open={googleOpen}
        onOpenChange={setGoogleOpen}
        request={(method, params) => hostRequest(googleFor?.environmentId ?? "", method, params)}
        account={googleFor?.account ? { slot: googleFor.account.slot, label: googleFor.account.label } : undefined}
        suggestedLabel={nextGoogleLabel(googleHosts.flatMap((h) => h.accounts.map((a) => a.label)))}
        computerName={googleHosts.length > 1 ? googleHost?.name : undefined}
        onSignedIn={(account) => {
          toast.success(googleFor?.account ? `Signed in to ${account.label}` : `Added ${account.label}`);
          google.refresh();
        }}
      />

      <AddKeyDialog
        open={keyFor !== null}
        onOpenChange={(open) => !open && setKeyFor(null)}
        serviceName={keyProvider && isRoutedProvider(keyProvider) ? SIGN_IN_NAME[keyProvider] : ""}
        submit={({ name, key }) => window.aliax.addKey({ serviceId: keyFor ?? "meta", name, key })}
        onAdded={(name) => {
          toast.success(name ? `Added ${name}` : "Key added");
          void refresh(true);
        }}
      />

      <Dialog open={login !== null} onOpenChange={(open) => !open && closeLogin()}>
        <ModalPanel
          title={`Sign in to ${loginName}`}
          size="sm"
          description={
            login?.error ? undefined : (
              <span className="inline-flex items-center gap-2">
                <Spinner />
                Finish in the window that opened
              </span>
            )
          }
        >
          {login?.error ? (
            <ModalBody>
              <ErrorLine error={login.error} />
            </ModalBody>
          ) : null}
          <DialogFooter
            onCancel={closeLogin}
            confirmLabel={login?.error ? "Try again" : undefined}
            onConfirm={login ? () => void addAccount(login.serviceId, login.hint) : undefined}
          />
        </ModalPanel>
      </Dialog>
    </Page>
  );
}

/**
 * History from the local session logs. The page owns the loading: the
 * bundle and the index status at mount, and a 2.5 s poll while an index
 * pass runs, the first one or a Reindex, so the page's line counts it.
 */
export function StatsPage(): React.JSX.Element {
  const [data, setData] = useState<StatsBundle | null>(null);
  const [status, setStatus] = useState<StatsStatus | null>(null);
  const [reindexing, setReindexing] = useState(false);
  const [reindexError, setReindexError] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  const load = useCallback(async () => {
    const [bundle, next] = await Promise.all([window.aliax.stats(), window.aliax.statsStatus()]);
    setData(bundle);
    setStatus(next);
  }, []);

  // Polls the status until the pass settles, then reads the bundle once.
  const watch = useCallback(() => {
    if (timer.current !== null) return;
    timer.current = window.setInterval(async () => {
      const next = await window.aliax.statsStatus();
      setStatus(next);
      if (!next.indexing && timer.current !== null) {
        window.clearInterval(timer.current);
        timer.current = null;
        setData(await window.aliax.stats());
      }
    }, 2500);
  }, []);

  useEffect(() => {
    void load();
    watch();
    return () => {
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
    };
  }, [load, watch]);

  const reindex = async () => {
    setReindexing(true);
    setReindexError(null);
    // The pass answers when it is done: the poll counts it meanwhile.
    watch();
    try {
      const result = await window.aliax.statsReindex();
      if (!result.ok) setReindexError(result.error);
      await load();
    } catch (err) {
      setReindexError(err instanceof Error ? err.message : String(err));
    } finally {
      setReindexing(false);
    }
  };

  const failure = reindexError !== null ? { words: "Couldn't reindex", raw: reindexError } : data?.unavailable ? { words: "Couldn't load the stats", raw: data.unavailable } : null;
  const description = failure ? (
    // A failure in plain words; the worker's own text on hover alone.
    <Tip label={<span className="min-w-0 break-words">{failure.raw}</span>}>
      <span role="alert" className="text-destructive">
        {failure.words}
      </span>
    </Tip>
  ) : status?.indexing
    ? // No count until the worker has one: "0 of 0" reads as broken.
      status.filesTotal > 0
      ? `Indexing ${status.filesDone.toLocaleString()} of ${status.filesTotal.toLocaleString()} session logs`
      : "Indexing session logs…"
    : data && data.totals.turns > 0
      ? `${compact(data.totals.turns)} turns in the last 30 days, updated ${dayTime(data.generatedAt)}`
      : undefined;

  return (
    <Page
      title="Stats"
      description={description}
      actions={
        <Button variant="ghost" size="sm" disabled={reindexing} onClick={() => void reindex()}>
          <BusyLabel busy={reindexing} label="Reindex" align="end" />
        </Button>
      }
    >
      {/* A Reindex is an index pass: the sections' bones until it lands, never the old charts under its count. */}
      <StatsView data={reindexing ? null : data} status={status} />
    </Page>
  );
}
