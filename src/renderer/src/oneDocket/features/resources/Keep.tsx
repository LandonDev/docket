import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { useRootSessionMeta, useSessionMeta } from "../../../lib/tcserver/store";
import { registry } from "../../../lib/connection";
import { loadToast } from "../../../components/ui/toaster";
import type { PageProps } from "../../../surfaces/pageAction";
import { hasFeature } from "./useMade";

export function Keep({ reference, host }: PageProps) {
  const thread = useSessionMeta(reference.sessionId);
  // The house is the top of the parent chain's, as the host's houseOf reads it.
  const root = useRootSessionMeta(reference.sessionId);
  const [state, setState] = useState<"ready" | "saving" | "kept">("ready");
  // A page reaches Resources only when he keeps it (docs/agents/resources.md "What counts"); a home chat has no Resources.
  if (!thread || !root || !(root.workspaceId || root.projectId || root.masterId || root.isMaster)) return null;
  // A master's own page is in its Resources as it is shown: there is nothing to keep, unless its host is from before that.
  if (thread.isMaster && !thread.parentId && hasFeature(host ?? thread.environmentId, "resources.shown")) return null;
  async function keep() {
    setState("saving");
    // A promise, not try/catch: the React Compiler refuses a component whose try holds `??`.
    const kept = await Promise.resolve()
      .then(() => registry.linkOf(host ?? thread!.environmentId).request("resources.made.change", { act: "keep", sessionId: reference.sessionId, pageId: reference.pageId }, { retry: false }))
      .then(() => true, () => false);
    if (kept) {
      setState("kept");
      return;
    }
    setState("ready");
    (await loadToast()).error("Could not keep this page");
  }
  return (
    <Button variant="ghost" size="sm" className="bg-background/80 text-muted-foreground hover:bg-background" disabled={state !== "ready"} onClick={() => void keep()}>
      {state === "kept" ? "Kept" : state === "saving" ? "Keeping…" : "Keep"}
    </Button>
  );
}
