import { useId, useState, type ReactNode } from "react";
import type { Server, ServersState } from "@shared/contract-servers";
import { Field } from "../../../chrome/DialogField";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { Input } from "../../../components/ui/input";
import { Spinner } from "../../../components/ui/spinner";
import { servers, wordsOf } from "../../../lib/servers";
import { ChangedKey } from "../ChangedKey";
import { addressOf, OFFLINE_CODES } from "../rows";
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
  // trusted since, in another window: the pane says it could not open, and Retry goes on
  if (code === "host-key-changed" && state.hostKeys.some((k) => k.serverId === server.id && k.changed)) return <ChangedKey state={state} call={servers.call} serverId={server.id} onTrusted={onAgain} onClose={onClose} />;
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
