import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { GhLogin } from "@server/shared/tools";
import { ModalBody, ModalPanel, useClosingDialog } from "../../../chrome/Modal";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { Region } from "../../../components/bones";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Dialog } from "../../../components/ui/dialog";
import { openUrl } from "../../../lib/native";
import { refusalWords } from "../../../lib/settingsHome";
import { CopyButton } from "../parts/CopyButton";
import type { Host } from "../parts/hostRpc";

/** A sign-in code's line, as LifeOS's sign-in shows its own: 16px on 24px, its figures even. */
const CODE = "font-mono text-base font-medium leading-6 text-foreground tabular-nums";
/** How often the dialog asks the computer whether gh has finished. */
export const GH_POLL_MS = 2000;

/**
 * The GitHub sign-in of another computer, on this window (plan two, lane M3; docs/agents/pc-setup.md "Tools and the
 * GitHub sign-in"): `host.gh.login` starts gh's own browser sign-in there and answers its one-time code, which shows
 * here with the time it has left, Open GitHub and Copy. He types it in any browser; the dialog asks the computer every
 * two seconds and closes itself once gh says it is signed in. A failure takes the code's place with Retry. Closing it
 * while the code waits stops gh there.
 */
export function GitHubSignIn({ host, onClose }: { host: Host; onClose: (signedIn: boolean) => void }) {
  const [login, setLogin] = useState<GhLogin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const mounted = useRef(true);
  const done = useRef(false);
  const { root, closeThen } = useClosingDialog(() => onClose(done.current), false);

  const take = (answer: GhLogin): void => {
    if (!mounted.current) return;
    if (answer.state === "done") {
      done.current = true;
      closeThen(() => onClose(true));
      return;
    }
    if (answer.state === "failed") setError(answer.reason);
    else if (answer.state === "none") setError("The sign-in ended there.");
    else setError(null);
    setLogin(answer);
  };
  const ask = (): Promise<void> =>
    host.request<GhLogin>("host.gh.login", { op: "start" }).then(take, (err: unknown) => {
      if (mounted.current) setError(refusalWords(err));
    });
  const askAgain = (): void => {
    setAsking(true);
    void ask().finally(() => mounted.current && setAsking(false));
  };
  const firstAsk = useEffectEvent(() => void ask());
  useEffect(() => {
    mounted.current = true;
    firstAsk();
    return () => {
      mounted.current = false;
    };
  }, []);

  const waiting = login?.state === "waiting" && !error;
  const poll = useEffectEvent(() => {
    void host.request<GhLogin>("host.gh.login", { op: "read" }).then(take, () => undefined);
    setNow(Date.now());
  });
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(poll, GH_POLL_MS);
    return () => window.clearInterval(timer);
  }, [waiting]);
  // The countdown moves each second, between the asks.
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);

  const cancel = (): void => {
    if (waiting) void host.request("host.gh.login", { op: "cancel" }).catch(() => undefined);
    closeThen(() => onClose(false));
  };
  const code = login?.state === "waiting" ? login : null;
  const left = code ? Math.max(0, Math.ceil((code.until - now) / 1000)) : 0;

  return (
    <Dialog {...root}>
      <ModalPanel onClose={cancel} title="Sign in to GitHub" description={`Type this code in any browser to sign in on ${host.name.name}.`} size="sm" data-gh-sign-in="">
        <ModalBody>
          <div className="flex items-baseline justify-between gap-3">
            {error ? (
              <p role="alert" data-code-failed="" className="min-w-0 text-xs leading-6 text-pretty text-destructive">
                {error}
              </p>
            ) : (
              // The code's own 24px line from a sample while gh starts: nothing moves when it lands.
              <Region loading={!code} label="Asking for a code" className="min-w-0" bones={<span data-code-bone="" className={CODE}>ABCD-1234</span>}>
                {code ? <span data-gh-code="" className={CODE}>{code.code}</span> : null}
              </Region>
            )}
            {error ? (
              <Button variant="ghost" size="xs" className="-me-2 shrink-0" disabled={asking} onClick={askAgain}>
                <BusyLabel busy={asking} label="Retry" align="end" />
              </Button>
            ) : code && left > 0 ? (
              <span className="text-xs text-muted-foreground tabular-nums">{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}</span>
            ) : null}
          </div>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" disabled={!code || !!error} onClick={() => code && void openUrl(code.url)}>
              Open GitHub
            </Button>
            {code && !error ? <CopyButton text={code.code} label="Copy code" /> : null}
          </div>
        </ModalBody>
        <DialogFooter onCancel={cancel} />
      </ModalPanel>
    </Dialog>
  );
}
