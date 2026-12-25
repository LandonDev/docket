import { useState } from "react";
import { LEND_MOST, type ServersState } from "@shared/contract-servers";
import { DialogFooter } from "../../chrome/ConfirmDialog";
import { Modal, ModalBody } from "../../chrome/Modal";
import { ServerPicker } from "./installs";
import { page } from "./tabs";

/** A terminal with a key lent to it (docs/agents/servers.md "11. Links between servers"): he picks the servers it signs in to while it is open. */
export function LendDialog({ state, serverId, onClose }: { state: ServersState; serverId: string; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const server = state.servers.find((s) => s.id === serverId);
  if (!server) return null;
  const many = picked.length > LEND_MOST;
  return (
    <Modal title={`New terminal on ${server.name}`} size="sm" onClose={onClose}>
      <ModalBody className="min-h-0">
        <ServerPicker label="Can sign in to, while it is open" servers={state.servers.filter((s) => s.id !== serverId && s.reachFrom === server.reachFrom)} groups={state.groups} picked={picked} onPicked={setPicked} />
        {many ? <p className="text-xs text-destructive">At most {LEND_MOST}</p> : null}
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Open" disabled={!picked.length || many} closeOnConfirm onConfirm={() => (onClose(), page.newTerminal(serverId, undefined, picked))} />
    </Modal>
  );
}
