import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { AntigravityAccountView, AntigravityCodeResult, AntigravityStartResult } from "@shared/contract-antigravity";
import { DialogFooter, ErrorLine } from "@renderer/chrome/ConfirmDialog";
import { Field } from "@renderer/chrome/DialogField";
import { ModalBody, ModalPanel } from "@renderer/chrome/Modal";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import { Dialog } from "@renderer/components/ui/dialog";
import { Input } from "@renderer/components/ui/input";
import { openUrl } from "@renderer/lib/native";
import { CopyButton } from "@renderer/surfaces/settings/parts/CopyButton";

/** The one line for a request that rejected (a dropped link): never its own text. */
const NOT_SENT = "That did not go through. Try again.";

type Request = <T>(method: string, params: unknown) => Promise<T>;
type Problem = { field: "code" | "label"; error: string };

/**
 * Antigravity's Google sign-in on one computer (docs/agents/antigravity.md
 * "Sign-in and sign-out"). Opening asks that computer's agy for its sign-in
 * link; he opens it, signs in on Google's page and pastes the code it shows,
 * which goes back to that agy alone. A new account takes its name here. A
 * code agy refused ends its login, so the confirm becomes Get a new link.
 * Closing cancels the login, and agy's half-made folder goes with it.
 */
export function GoogleSignInDialog({
  open,
  onOpenChange,
  request,
  account,
  suggestedLabel = "Google",
  computerName,
  onSignedIn,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A request to the computer whose agy signs in (`hostRequest` bound to it). */
  request: Request;
  /** Signing an account in again: its folder and name are kept, so no Name field. */
  account?: { slot: string; label: string };
  /** The Name field's first value for a new account. */
  suggestedLabel?: string;
  /** Said under the title when the page shows more than one computer. */
  computerName?: string;
  onSignedIn: (account: AntigravityAccountView) => void;
}) {
  const [loginId, setLoginId] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [label, setLabel] = useState(suggestedLabel);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [ended, setEnded] = useState(false);
  const [sending, setSending] = useState(false);
  // An answer for an attempt the person closed or replaced says nothing.
  const attempt = useRef(0);
  // The login agy still holds open, cancelled when the dialog closes.
  const live = useRef<string | null>(null);

  const start = async () => {
    const n = ++attempt.current;
    setLoginId(null);
    setUrl(null);
    setStartError(null);
    setEnded(false);
    setCode("");
    const result = await request<AntigravityStartResult>("antigravity.signIn.start", account ? { slot: account.slot } : {}).catch((err: unknown) => err as Error);
    if (n !== attempt.current) {
      if (!(result instanceof Error)) void request("antigravity.signIn.cancel", { loginId: result.loginId }).catch(() => {});
      return;
    }
    if (result instanceof Error) {
      setStartError(result.message || NOT_SENT);
      return;
    }
    if (result.url === null) {
      // agy was signed in already: nothing to paste.
      onOpenChange(false);
      onSignedIn(result.account);
      return;
    }
    live.current = result.loginId;
    setLoginId(result.loginId);
    setUrl(result.url);
  };

  const cancelLive = useEffectEvent(() => {
    if (live.current) void request("antigravity.signIn.cancel", { loginId: live.current }).catch(() => {});
    live.current = null;
  });
  // Opening again starts its own login; the suggestion is read then.
  const onOpenChanged = useEffectEvent((isOpen: boolean) => {
    if (isOpen) {
      setLabel(suggestedLabel);
      setProblem(null);
      void start();
      return;
    }
    attempt.current++;
    cancelLive();
    setSending(false);
  });
  useEffect(() => onOpenChanged(open), [open]);
  // Unmounted with a login open (a failure card that went away): agy is stopped all the same.
  useEffect(() => () => cancelLive(), []);

  const send = async () => {
    if (!loginId || !code.trim() || sending) return;
    const n = ++attempt.current;
    setSending(true);
    setProblem(null);
    const result = await request<AntigravityCodeResult>("antigravity.signIn.code", { loginId, code, ...(account ? {} : { label }) }).catch(
      (): AntigravityCodeResult => ({ ok: false, error: NOT_SENT, field: "code", ended: false }),
    );
    if (n !== attempt.current) return;
    setSending(false);
    if (result.ok) {
      live.current = null;
      onOpenChange(false);
      onSignedIn(result.account);
      return;
    }
    setProblem({ field: result.field, error: result.error });
    if (result.ended) {
      // agy's login is over: its link is spent, and only a new one signs in.
      live.current = null;
      setLoginId(null);
      setUrl(null);
      setEnded(true);
    }
  };

  const confirm = () => {
    if (startError || ended) {
      setProblem((p) => (p?.field === "label" ? p : null));
      void start();
    } else void send();
  };

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    confirm();
  };

  const starting = !startError && !ended && url === null;
  const confirmLabel = startError ? "Try again" : ended ? "Get a new link" : "Sign in";

  return (
    <Dialog open={open} onOpenChange={(next) => (next || !sending) && onOpenChange(next)}>
      <ModalPanel title={account ? `Sign in to ${account.label}` : "Add Google account"} description={computerName ? `On ${computerName}` : undefined} size="sm" busy={sending}>
        <ModalBody>
          {startError ? (
            <ErrorLine error={startError} />
          ) : (
            <>
              <div className="flex items-center gap-1">
                <Button variant="outline" size="sm" disabled={url === null} onClick={() => url && void openUrl(url)}>
                  <BusyLabel busy={starting} label="Open sign-in page" busyLabel="Getting a link…" />
                </Button>
                {url ? <CopyButton text={url} label="Copy link" /> : null}
              </div>
              <Field label="Code" error={problem?.field === "code" ? problem.error : null} hint="Paste the code Google shows once you sign in.">
                <Input
                  autoComplete="off"
                  spellCheck={false}
                  value={code}
                  readOnly={sending || ended}
                  onChange={(e) => {
                    setCode(e.target.value);
                    if (problem?.field === "code") setProblem(null);
                  }}
                  onKeyDown={onEnter}
                />
              </Field>
              {account ? null : (
                <Field label="Name" error={problem?.field === "label" ? problem.error : null}>
                  <Input
                    value={label}
                    readOnly={sending}
                    onChange={(e) => {
                      setLabel(e.target.value);
                      if (problem?.field === "label") setProblem(null);
                    }}
                    onKeyDown={onEnter}
                  />
                </Field>
              )}
            </>
          )}
        </ModalBody>
        <DialogFooter
          onCancel={() => onOpenChange(false)}
          confirmLabel={confirmLabel}
          pending={sending}
          disabled={!startError && !ended && (!loginId || !code.trim())}
          onConfirm={confirm}
        />
      </ModalPanel>
    </Dialog>
  );
}

