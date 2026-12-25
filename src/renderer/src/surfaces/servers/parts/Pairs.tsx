import { useState } from "react";
import type { Server, ServerPair } from "@shared/contract-servers";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { FieldRow } from "../../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { ChoiceSelect } from "../../../components/choice-select";
import { PageRow, PageSection } from "../../../components/page";
import { Button } from "../../../components/ui/button";
import { RadioChoice, RadioGroup } from "../../../components/ui/radio-group";
import { StatusMark } from "../../../components/ui/status";
import { dayShort } from "../../../lib/duration";
import type { ServersPartProps } from "../parts";
import { lineOf } from "../said";

/** Which servers one may sign in to by itself (docs/agents/servers.md "7. Keys, access and links screens"): a section of its settings. */
export function Body({ state, call, serverId }: ServersPartProps) {
  const [linking, setLinking] = useState(false);
  const [failed, setFailed] = useState<{ id: string; line: string } | null>(null);
  const server = state.servers.find((s) => s.id === serverId);
  if (!server) return null;
  const pairs = state.pairs.filter((p) => p.fromId === server.id);
  const others = state.servers.filter((s) => s.id !== server.id && !pairs.some((p) => p.toId === s.id));
  return (
    <PageSection
      title="Can sign in to"
      action={
        others.length ? (
          <Button size="sm" variant="ghost" onClick={() => setLinking(true)}>
            Link…
          </Button>
        ) : null
      }
    >
      {pairs.map((p) => (
        <PageRow key={p.id} title={state.servers.find((s) => s.id === p.toId)?.name ?? "A removed server"} description={factsOf(p)} error={failed?.id === p.id ? failed.line : p.error}>
          {p.state === "making" ? (
            <StatusMark state="working" word="Linking" />
          ) : (
            <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={() => void call("servers.pairs.remove", { id: p.id }).catch((err: unknown) => setFailed({ id: p.id, line: lineOf(err) }))}>
              Remove
            </Button>
          )}
        </PageRow>
      ))}
      {pairs.length ? null : <p className="py-2 text-xs text-muted-foreground">No servers</p>}
      {linking ? <LinkDialog server={server} others={others} call={call} onClose={() => setLinking(false)} /> : null}
    </PageSection>
  );
}
const factsOf = (p: ServerPair): string => `${p.mode === "lasting" ? "With a key of its own" : "While Docket is on it"}, as ssh ${p.alias}, since ${dayShort(p.createdAt)}`;

function LinkDialog({ server, onClose, ...rest }: { server: Server; others: Server[]; call: ServersPartProps["call"]; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Let ${server.name} sign in to another server`} size="sm" busy={busy} onClose={onClose}>
      <LinkForm {...rest} fromId={server.id} busy={busy} setBusy={setBusy} onClose={onClose} />
    </Modal>
  );
}
function LinkForm({ fromId, others, call, busy, setBusy, onClose }: { fromId: string; others: Server[]; call: ServersPartProps["call"]; busy: boolean; setBusy: (busy: boolean) => void; onClose: () => void }) {
  const close = useModalClose();
  const [toId, setToId] = useState(others[0]!.id);
  const [mode, setMode] = useState<ServerPair["mode"]>("lend");
  const [error, setError] = useState<string | null>(null);
  const link = async () => {
    setBusy(true);
    setError(null);
    try {
      await call("servers.pairs.add", { fromId, toId, mode });
      setBusy(false);
      close?.(onClose);
    } catch (err) {
      setError(lineOf(err));
      setBusy(false);
    }
  };
  return (
    <>
      <ModalBody>
        <FieldRow label="Server">
          <ChoiceSelect label="Server" value={toId} onChange={setToId} options={others.map((s) => ({ value: s.id, label: s.name }))} className="w-48" />
        </FieldRow>
        <RadioGroup aria-label="For how long" value={mode} onValueChange={(next) => setMode(next)}>
          <RadioChoice value="lend" label="While Docket is on it" description="Nothing is left on the server." />
          <RadioChoice value="lasting" label="Always" description="With a key made there for this alone." />
        </RadioGroup>
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={onClose} pending={busy} confirmLabel="Link" onConfirm={() => void link()} />
    </>
  );
}
