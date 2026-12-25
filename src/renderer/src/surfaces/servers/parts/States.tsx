import { useId, useState, type ReactNode } from "react";
import type { Server, ServersState } from "@shared/contract-servers";
import { Check, CircleAlert, Copy } from "../../../chrome/icons";
import { Field } from "../../../chrome/DialogField";
import { Tip } from "../../../components/tip";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { Input } from "../../../components/ui/input";
import { Spinner } from "../../../components/ui/spinner";
import { copyText } from "../../../lib/clipboard";
import { dayShort } from "../../../lib/duration";
import { servers, wordsOf } from "../../../lib/servers";
import { SwapIcon } from "../../../motion/IconSwap";
import { addressOf, OFFLINE_CODES } from "../rows";
import { failed } from "../say";
import { page } from "../tabs";

/** What stands in a pane with no terminal in it: connecting, a changed identity, a login that was refused, no answer. */

export function Connecting({ name, onCancel }: { name: string; onCancel: () => void }) {
  return (
    <div role="status" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6">
      <div className="flex max-w-full items-center gap-2 text-[13px] leading-5 text-foreground">
        <Spinner aria-hidden className="shrink-0" />
        <span className="min-w-0 truncate">Connecting to {name}</span>
      </div>
      <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

function CopyLine({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-1">
      <code className="min-w-0 flex-1 truncate font-mono text-xs leading-5 text-foreground">{text}</code>
      <Tip label={copied ? "Copied" : "Copy"}>
        <Button variant="ghost" size="icon-xs" aria-label="Copy the command" className="text-muted-foreground" onClick={() => void copyText(text).then(() => setCopied(true), failed("Couldn't copy the command"))}>
          <SwapIcon swapped={copied} from={<Copy />} to={<Check />} />
        </Button>
      </Tip>
    </div>
  );
}

const keyFile = (type: string): string => (type.includes("ecdsa") ? "ecdsa" : type.includes("rsa") ? "rsa" : "ed25519");

/** The server answered with another key. Only he can go on, so nothing signs in until he does. */
export function KeyChanged({ server, state, onTrusted, onClose }: { server: Server; state: ServersState; onTrusted: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const row = state.hostKeys.find((k) => k.serverId === server.id);
  const changed = row?.changed;
  const trust = (): void => {
    if (!changed) return onTrusted();
    setBusy(true);
    servers
      .call("servers.hostKey.accept", { serverId: server.id, fingerprint: changed.fingerprint })
      .then(onTrusted, failed("Couldn't trust the new key"))
      .finally(() => setBusy(false));
  };
  return (
    <div className="flex min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-6">
      <section role="alert" className="m-auto flex w-full max-w-[460px] flex-col">
        <h2 className="m-0 flex items-start gap-2 text-sm leading-[22px] font-medium text-foreground">
          <CircleAlert aria-hidden className="mt-[3px] size-4 shrink-0 text-warning" />
          <span className="min-w-0 text-pretty [overflow-wrap:anywhere]">{server.name} answered with a different key</span>
        </h2>
        <div className="flex flex-col ps-6">
          <p className="m-0 mt-1 text-[13px] leading-5 text-pretty text-muted-foreground">It may have been reinstalled, or another machine may be answering in its place. Docket has not signed in.</p>
          {row && changed ? (
            <dl className="m-0 mt-4 grid grid-cols-[4.5rem_minmax(0,1fr)] gap-y-1 text-xs leading-5">
              <dt className="text-muted-foreground">{dayShort(row.trusted.at)}</dt>
              <dd className="m-0 font-mono break-all text-foreground">{row.trusted.fingerprint}</dd>
              <dt className="text-muted-foreground">Now</dt>
              <dd className="m-0 font-mono break-all text-foreground">{changed.fingerprint}</dd>
            </dl>
          ) : null}
          <p className="m-0 mt-4 text-xs leading-4 text-muted-foreground">To compare, run this on the server itself</p>
          <CopyLine text={`ssh-keygen -lf /etc/ssh/ssh_host_${keyFile(changed?.type ?? row?.trusted.type ?? "")}_key.pub`} />
          <div className="mt-4 flex gap-2">
            <Button size="sm" variant="secondary" disabled={busy || !changed} onClick={trust}>
              <BusyLabel busy={busy} label="Trust the new key" />
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

/** A password, or a key's passphrase, asked for where it is needed. It goes to the service and is kept only if he says so. */
function SecretForm({ label, words, of, onDone, start }: { label: string; words: string; of: { at: "server" | "key"; id: string }; onDone: () => void; start?: ReactNode }) {
  const [secret, setSecret] = useState("");
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keepId = useId();
  const go = (): void => {
    if (!secret || busy) return;
    setBusy(true);
    setError(null);
    servers
      .call("servers.secret.set", { of, secret, keep })
      .then(onDone, (err: unknown) => setError(wordsOf(err)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="flex min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-6">
      <form
        className="m-auto flex w-full max-w-80 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          go();
        }}
      >
        <p className="m-0 text-sm font-medium text-pretty text-foreground">{words}</p>
        <Field label={label} error={error}>
          <Input autoFocus type="password" autoComplete="off" value={secret} onChange={(event) => setSecret(event.target.value)} />
        </Field>
        <label htmlFor={keepId} className="flex items-center gap-2 text-[13px] leading-5 text-foreground">
          <Checkbox id={keepId} checked={keep} onCheckedChange={(on) => setKeep(on === true)} />
          Keep it for next time
        </label>
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={!secret || busy}>
            <BusyLabel busy={busy} label="Sign in" />
          </Button>
          {start}
        </div>
      </form>
    </div>
  );
}

/** A pane whose terminal could not be opened: why, and what he can do about it here. */
export function Trouble({ server, state, code, words, onAgain, onClose }: { server: Server; state: ServersState; code: string | null; words: string; onAgain: () => void; onClose: () => void }) {
  const settings = (
    <Button type="button" size="sm" variant="ghost" onClick={() => page.ask({ is: "settings", serverId: server.id })}>
      Settings…
    </Button>
  );
  if (code === "host-key-changed") return <KeyChanged server={server} state={state} onTrusted={onAgain} onClose={onClose} />;
  if (server.auth.by === "password" && (code === "no-login" || code === "wrong-login"))
    return <SecretForm label={`Password for ${addressOf(server)}`} words={code === "no-login" ? `Sign in to ${server.name}` : words} of={{ at: "server", id: server.id }} onDone={onAgain} start={settings} />;
  const { auth } = server;
  const key = auth.by === "key" ? state.keys.find((k) => k.id === auth.keyId) : undefined;
  if (key && code === "key-locked") return <SecretForm label={`Passphrase for ${key.name}`} words={words} of={{ at: "key", id: key.id }} onDone={onAgain} start={settings} />;
  const offline = code !== null && OFFLINE_CODES.has(code);
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>{offline ? `${server.name} is offline` : `Couldn't open ${server.name}`}</EmptyTitle>
        <EmptyDescription className="[overflow-wrap:anywhere]">{words}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={onAgain}>
            Retry
          </Button>
          {settings}
        </div>
      </EmptyContent>
    </Empty>
  );
}
