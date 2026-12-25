/** A server that answered with another identity: old and new, what it may mean, and his choice. Nothing has signed in. */
import { useState } from "react";
import type { ServerHostKey } from "@shared/contract-servers";
import { ErrorLine } from "../../chrome/ConfirmDialog";
import { Check, CircleAlert, Copy } from "../../chrome/icons";
import { Modal, ModalBody } from "../../chrome/Modal";
import { Tip } from "../../components/tip";
import { BusyLabel, Button } from "../../components/ui/button";
import { COPIED_MS, copyText } from "../../lib/clipboard";
import { dayTime } from "../../lib/duration";
import { SwapIcon } from "../../motion/IconSwap";
import type { ServersPartProps } from "./parts";
import { lineOf } from "./said";

export function CopyLine({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void copyText(text).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), COPIED_MS);
      },
      () => {},
    );
  return (
    <div className="flex min-w-0 items-center gap-1">
      <code className="min-w-0 font-mono text-xs leading-5 text-foreground [overflow-wrap:anywhere]">{text}</code>
      <Tip label={copied ? "Copied" : "Copy"}>
        <Button variant="ghost" size="icon-xs" aria-label={label} className="shrink-0 text-muted-foreground" onClick={copy}>
          <SwapIcon swapped={copied} from={<Copy />} to={<Check />} />
        </Button>
      </Tip>
    </div>
  );
}

/** Where sshd keeps the key of this type, for the check on the machine itself. */
const FILE: Record<string, string> = { "ssh-ed25519": "ssh_host_ed25519_key", "ssh-rsa": "ssh_host_rsa_key", "rsa-sha2-256": "ssh_host_rsa_key", "rsa-sha2-512": "ssh_host_rsa_key" };
export const fingerprintCommand = (type: string): string => `ssh-keygen -lf /etc/ssh/${FILE[type] ?? (type.startsWith("ecdsa") ? "ssh_host_ecdsa_key" : "ssh_host_ed25519_key")}.pub`;

type Props = Pick<ServersPartProps, "state" | "call"> & { serverId: string; onClose?: () => void; onTrusted?: () => void };
const rowOf = ({ state, serverId }: Pick<Props, "state" | "serverId">): (ServerHostKey & { changed: NonNullable<ServerHostKey["changed"]> }) | null => {
  const row = state.hostKeys.find((k) => k.serverId === serverId);
  return row?.changed ? { ...row, changed: row.changed } : null;
};

function Facts({ row, call, onClose, onTrusted }: Pick<Props, "call" | "onClose" | "onTrusted"> & { row: NonNullable<ReturnType<typeof rowOf>> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trust = () => {
    setBusy(true);
    setError(null);
    call("servers.hostKey.accept", { serverId: row.serverId, fingerprint: row.changed.fingerprint }).then(
      () => {
        setBusy(false);
        onTrusted?.();
      },
      (err: unknown) => {
        setBusy(false);
        setError(lineOf(err));
      },
    );
  };
  return (
    <>
      <p className="text-[13px] leading-5 text-pretty text-muted-foreground">It may have been reinstalled, or another machine may be answering in its place. Docket has not signed in.</p>
      <dl className="mt-4 grid grid-cols-[4.75rem_minmax(0,1fr)] gap-y-1 text-xs leading-5">
        <dt className="text-muted-foreground">{dayTime(row.trusted.at)}</dt>
        <dd className="font-mono break-all text-foreground">{row.trusted.fingerprint}</dd>
        <dt className="text-muted-foreground">Now</dt>
        <dd className="font-mono break-all text-foreground">{row.changed.fingerprint}</dd>
      </dl>
      <p className="mt-4 text-xs leading-4 text-muted-foreground">To compare, run this on the server itself</p>
      <CopyLine text={fingerprintCommand(row.changed.type)} label="Copy the command" />
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" disabled={busy} onClick={trust}>
          <BusyLabel busy={busy} label="Trust the new key" />
        </Button>
        {onClose ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
            Close
          </Button>
        ) : null}
      </div>
      <ErrorLine error={error} />
    </>
  );
}
const titleOf = ({ state, serverId }: Pick<Props, "state" | "serverId">): string => `${state.servers.find((s) => s.id === serverId)?.name ?? "The server"} answered with a different key`;

/** In a terminal's place, where he meets it. Draws nothing for a server whose key stands. */
export function ChangedKey(props: Props) {
  const row = rowOf(props);
  if (!row) return null;
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-x-hidden overflow-y-auto p-6 font-sans">
      <section role="alert" className="m-auto flex w-full max-w-[500px] flex-col">
        <h2 className="flex items-start gap-2 text-sm leading-[22px] font-medium text-foreground">
          <CircleAlert aria-hidden className="mt-[3px] size-4 shrink-0 text-warning" />
          <span className="min-w-0 text-pretty [overflow-wrap:anywhere]">{titleOf(props)}</span>
        </h2>
        <div className="mt-1 flex flex-col ps-6">
          <Facts {...props} row={row} />
        </div>
      </section>
    </div>
  );
}

/** The same as a dialog, for a place with no terminal to stand in (the list, a copy that failed). */
export function ChangedKeyDialog({ onClose, ...props }: Props & { onClose: () => void }) {
  const row = rowOf(props);
  if (!row) return null;
  return (
    <Modal title={titleOf(props)} size="sm" onClose={onClose}>
      <ModalBody className="gap-0 pb-5">
        <Facts call={props.call} row={row} onTrusted={props.onTrusted ?? onClose} />
      </ModalBody>
    </Modal>
  );
}
