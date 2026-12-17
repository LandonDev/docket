import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { workspaceIdentity, type GroupInput } from "../../identity";
import { AddDialog } from "./AddDialog";
import { AddToJobItem, CodeSection, type WorkspaceLinks } from "./index";

const base = { environmentId: "box", createdAt: 1, git: true, path: "/site" };
const input: GroupInput = {
  primary: "local", box: "box", ownOrder: [], reachable: new Set(["box"]), workOn: new Set(["box"]),
  workspaces: [
    { ...base, id: "campus", name: "Campus", kind: "work", sector: "campus" },
    { ...base, id: "site", name: "Site", linkId: "wl_site" },
    { ...base, id: "copy", name: "Site", linkId: "wl_site", environmentId: "local" },
    { ...base, id: "press", name: "Press", kind: "work", sector: "press" },
    { ...base, id: "docs", name: "Docs", path: "/docs" },
    { ...base, id: "library", name: "Library", path: "/library" },
    { ...base, id: "studio", name: "Studio", kind: "work", sector: "studio" },
  ],
};

type Scene = "loading" | "offline" | "failed" | "list" | "confirm" | "empty" | "controls";
export function CombinePreview({ side = "job", scene = "list" }: { side?: "job" | "code"; scene?: Scene }) {
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(false);
  const jobKey = "job:campus";
  const codeKey = "code:wl_site";
  const identity = workspaceIdentity({
    ...input, links: [],
    workspaces: input.workspaces.filter((w) =>
      scene === "empty" ? (w.kind === "work") === (side === "job")
        : scene === "list" || scene === "confirm" || scene === "controls" || w.kind !== "work" || w.id === "campus"),
  });
  const model: WorkspaceLinks = {
    identity, links: [],
    state: () => !ready && (scene === "loading" || scene === "offline" || scene === "failed") ? scene : "ready",
    retry: () => setReady(true),
    set: async () => {},
  };
  const from = identity.groups.get(side === "job" ? jobKey : codeKey)!;
  return (
    <div data-preview-stage="" className="h-[480px] bg-background">
      {scene === "controls" || closed ? (
        <div className="mx-auto max-w-md space-y-4 p-4">
          <AddToJobItem model={model} onAdded={() => setClosed(true)} codeKey={codeKey} label="Site menu" trigger={<Button variant="secondary">Site</Button>}
            rows={[]} onPick={() => {}} />
          <CodeSection model={model} onAdded={() => setClosed(true)} jobKey={jobKey} />
        </div>
      ) : (
        <AddDialog model={model} onAdded={() => setClosed(true)} from={from} onClose={() => setClosed(true)}
          initialChoice={scene === "confirm" ? side === "job" ? codeKey : jobKey : undefined} />
      )}
    </div>
  );
}
