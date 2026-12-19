import { useState } from "react";
import { loadToast } from "../components/ui/toaster";
import {
  PICKED_PROVIDERS,
  SERVICE_OF,
  SIGN_IN_NAME,
  isPickedProvider,
  type AccountsSnapshot,
  type PickedProvider,
} from "@server/shared/accounts";
import { Spinner } from "../components/ui/spinner";
import { registry } from "../lib/connection";
import { defaultSessionChoice } from "../lib/models";
import { accountsStore, useAccounts } from "../stores/accounts";
import { LogIn } from "./icons";
import { RailRow } from "./RailRow";

/** B10's word for a sign-in window closed before it finished. */
const CANCELLED = "cancelled";

/**
 * Which account the rail asks the person to sign in to, or null. Only a
 * window that can sign in (the desktop, not /ui), once this machine's
 * snapshot has loaded, and only while neither Claude nor Codex has a
 * profile: the provider of the default harness when it is routed, else
 * Claude.
 */
export function signInTarget({
  canSignIn,
  loaded,
  snapshot,
  harness,
}: {
  canSignIn: boolean;
  loaded: boolean;
  snapshot: AccountsSnapshot;
  harness: string;
}): PickedProvider | null {
  if (!canSignIn || !loaded) return null;
  if (PICKED_PROVIDERS.some((p) => snapshot.providers[p].profiles.length > 0)) return null;
  return isPickedProvider(harness) ? harness : "claude";
}

/** The live target: this machine's accounts and the harness a new thread gets. */
export function useSignInTarget(): PickedProvider | null {
  return useSignIn().provider;
}

/** The provider to sign in to, and whether any account is signed in, from one read of the accounts. */
export function useSignIn(): { provider: PickedProvider | null; signedIn: boolean } {
  const { snapshot, loaded } = useAccounts(registry.primary().environmentId);
  return {
    provider: signInTarget({ canSignIn: !!window.aliax, loaded, snapshot, harness: defaultSessionChoice().harness }),
    signedIn: loaded && PICKED_PROVIDERS.some(p => snapshot.providers[p].profiles.length > 0),
  };
}

/** The row as drawn: the accent glyph and the verb, or the spinner while it runs. */
export function SignInRowView({
  provider,
  pending,
  onClick,
}: {
  provider: PickedProvider;
  pending: boolean;
  onClick?: () => void;
}) {
  return (
    <RailRow
      icon={pending ? undefined : LogIn}
      glyph={pending ? <Spinner /> : undefined}
      glyphClassName={pending ? undefined : "text-accent"}
      label={<span className="text-foreground">{pending ? "Signing in…" : `Sign in to ${SIGN_IN_NAME[provider]}`}</span>}
      aria-busy={pending || undefined}
      onClick={pending ? undefined : onClick}
    />
  );
}

/** Plain words a person can read: one line, starting with a capital, ending a sentence, no address or path. */
export function readableLine(text: string): boolean {
  return /^[A-Z][^\n]{0,160}[.!?]$/.test(text) && !/[/\\]|https?:|::/.test(text);
}

/** A failed sign-in: one toast in plain words; the host's own text under it only when it reads as a sentence. */
function failed(provider: PickedProvider, raw: string): void {
  const description = readableLine(raw) ? raw : undefined;
  void loadToast().then((toast) => toast.error(`Couldn't sign in to ${SIGN_IN_NAME[provider]}`, description ? { description } : undefined));
}

/**
 * The foot's first row while this machine is signed in nowhere. A click
 * opens the sign-in window; success says nothing more (the row leaves and
 * the usage meter takes the foot), a cancel says nothing, a failure is one
 * toast.
 */
export function SignInRow({ provider }: { provider: PickedProvider }) {
  const [pending, setPending] = useState(false);
  const signIn = async () => {
    if (pending || !window.aliax) return;
    setPending(true);
    try {
      const result = await window.aliax.loginStart(SERVICE_OF[provider]);
      if (result.ok) void accountsStore.refresh(registry.primary().environmentId, provider);
      else if (result.error !== CANCELLED) failed(provider, result.error);
    } catch (err) {
      failed(provider, err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  };
  return <SignInRowView provider={provider} pending={pending} onClick={() => void signIn()} />;
}
