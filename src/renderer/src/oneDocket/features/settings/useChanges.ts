import { useRef, useState } from "react";
import type { CatalogChange, CatalogOperation, WorkspaceCatalog } from "@shared/contract-oneDocket";
import type { CatalogSync } from "../catalogSync/client";
import { dialogErrorWords } from "../../../lib/dialogErrorWords";

type Reply = Awaited<ReturnType<CatalogSync["apply"]>>;
type Operation = { change: CatalogChange; done?: (reply: Extract<Reply, { ok: true }>) => void };
const reasons = {
  conflict: "Someone changed the list. Check the latest version before trying again.",
  offline: "The box didn’t confirm this change. Retry to check the same request.",
  invalid: "The box couldn’t apply this change. Check the names and repo assignments.",
  busy: "Another change is still saving. Try again.",
  denied: "Only the box owner can edit this list.",
  unsupported: "This box can’t edit the list.",
  reused: "The box rejected this request. Check the list before trying again.",
};

async function runAction(action: () => Promise<void>, setError: (message: string) => void, release: () => void) {
  try {
    await action();
  } catch (e) {
    setError(dialogErrorWords(e) || "Check the connection and try again.");
  } finally {
    release();
  }
}

// Native actions depend on the native owner. Only box changes need catalog sync.
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [closing, setClosing] = useState(false);
  const lock = useRef(false);
  async function run(action: () => Promise<void>) {
    if (lock.current || closing) return;
    lock.current = true;
    setBusy(true);
    setError("");
    return runAction(action, setError, () => {
      setBusy(false);
      lock.current = false;
    });
  }
  return {
    busy,
    closing,
    error,
    run,
    setError,
    finish: () => setClosing(true),
    clear: () => {
      setError("");
      setClosing(false);
    },
  };
}

export function useChanges(sync: CatalogSync, layout: WorkspaceCatalog, writable: boolean) {
  const action = useAction();
  const { busy, setError, run } = action;
  const [retry, setRetry] = useState<(CatalogOperation & Pick<Operation, "done">) | null>(null);
  const current = () => writable && sync.getStatus().state === "ready" && sync.getSnapshot() === layout;
  async function send(op: CatalogOperation & Pick<Operation, "done">) {
    const result = await sync.apply(op.change, op.baseRevision, op.operationId);
    if (result.ok) {
      setRetry(null);
      op.done?.(result);
      return;
    }
    setError(reasons[result.reason]);
    setRetry(result.reason === "offline" ? op : null);
  }
  // Only the box operation has a replay receipt. Never repeat native creation.
  function save(change: CatalogChange | (() => CatalogChange | Promise<CatalogChange>), done?: Operation["done"]) {
    return run(async () => {
      if (!current()) throw Error("The list changed. Check the latest version and try again.");
      const request = typeof change === "function" ? await change() : change;
      if (!current()) throw Error("The list changed. Check the latest version and try again.");
      await send({ change: request, baseRevision: layout.revision, operationId: crypto.randomUUID(), done });
    });
  }
  return {
    ...action,
    save,
    blocked: busy || action.closing || !writable || !!retry,
    retry: retry ? () => run(() => send(retry)) : null,
    clear: () => {
      action.clear();
      setRetry(null);
    },
  };
}
