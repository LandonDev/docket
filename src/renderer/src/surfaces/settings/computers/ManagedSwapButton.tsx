import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { useEnvironments } from "../../../lib/connection";
import { useHostKind } from "../../../lib/settings/computerKind";
import { useWorkspaces } from "../../../lib/tcserver/workspaces";
import { isGiverHere } from "../hosts/computersText";
import { ManagedSwapDialog } from "./ManagedSwap";
import { useComputers } from "./SetUpHere";
import type { KindJob } from "./kind";

/** On the Kind row of a computer that holds an old full key, in the giver's window only: the swap's dialog. */
export function ManagedSwapButton({ environmentId, name }: { environmentId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const kind = useHostKind(environmentId);
  const giver = useComputers().value?.giver ?? null;
  const here = isGiverHere(giver, useEnvironments());
  const jobs: KindJob[] = useWorkspaces().flatMap((w) => (w.kind === "work" && w.sector ? [{ sector: w.sector, name: w.name }] : []));
  // Open, the dialog stays while the swap moves its kind: it says how the press ended.
  if (!open && (kind !== "admin" || !here || jobs.length === 0)) return null;
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Change to a managed computer…
      </Button>
      {open ? <ManagedSwapDialog envId={environmentId} name={name} jobs={jobs} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
