import { useEffect, useState } from "react";
import type { WorkspaceLink } from "@shared/contract-work-links";
import { loadToast, Toaster } from "../../../components/ui/toaster";
import { removeFailed, showAdded } from "./useWorkspaceLinks";
import { Button } from "../../../components/ui/button";
import { codeForLink, workspaceIdentity, type GroupInput } from "../../identity";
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

const site: WorkspaceLink = {
  id: "site", workHost: "box", workWorkspaceId: "campus", workName: "Campus", workSector: "campus",
  codeHost: "box", codeWorkspaceId: "site", codeName: "Site", codeLinkId: "wl_site", madeAt: 1,
};
const copy = { ...site, id: "old", codeHost: "local", codeWorkspaceId: "copy", codeLinkId: null, madeAt: 0 };
const docs = { ...site, id: "docs", codeWorkspaceId: "docs", codeName: "Docs", codeLinkId: null, madeAt: 2 };
const long = "Community outreach and student services website for the university extension program";
const jobKey = "job:campus";
const codeKey = "code:wl_site";

type Scene = "loading" | "offline" | "failed" | "list" | "confirm" | "empty" | "controls"
  | "readonly" | "partial" | "undoRemaining" | "linked" | "remove" | "removeError" | "toast" | "menu" | "longRow" | "longTitle" | "error" | "sectionLoading";

export function CombinePreview({ side = "job", scene = "list" }: { side?: "job" | "code"; scene?: Scene }) {
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(false);
  const toastScene = scene === "toast" || scene === "undoRemaining";
  const [links, setLinks] = useState<WorkspaceLink[]>(() => {
    if (scene === "partial" || scene === "undoRemaining" || scene === "remove") return [copy, site, docs];
    return ["readonly", "linked", "removeError", "longRow", "toast"].includes(scene) ? [site, docs] : [];
  });
  const [css, setCss] = useState("");
  const identity = workspaceIdentity({
    ...input, links,
    workspaces: input.workspaces
      .filter((w) => scene !== "empty" || (w.kind === "work") === (side === "job"))
      .map((w) => scene === "longRow" && w.linkId || scene === "longTitle" && (side === "job" ? w.id === "campus" : w.linkId)
        ? { ...w, name: long } : w),
  });
  const model: WorkspaceLinks = {
    identity, links,
    state: (job) => {
      if (ready) return "ready";
      if (scene === "readonly") return "readonly";
      if (scene === "sectionLoading" || scene === "loading") return "loading";
      if (scene === "offline") return job.key === "job:press" ? "readonly" : "offline";
      if (scene === "failed") return "failed";
      return "ready";
    },
    retry: () => setReady(true),
    // The folder dialog is the computer's own: a preview has none to open.
    pickFolder: () => {},
    add: async () => {
      if (scene === "error") throw new Error("Access changed. Check the project and try again.");
    },
    remove: async ({ code }) => {
      if (scene === "removeError") throw new Error("Access changed. Check the project and try again.");
      if (scene === "partial" && code.key === codeKey && links.includes(copy)) {
        setLinks([site, docs]);
        throw new Error(removeFailed);
      }
      setLinks((rows) => rows.filter((item) => codeForLink(identity, item)?.key !== code.key));
    },
  };
  useEffect(() => {
    if (!toastScene) return;
    const job = identity.groups.get(jobKey);
    const code = identity.groups.get(codeKey);
    if (job?.kind === "job" && code?.kind === "code") {
      showAdded(job, code, async () => {
        if (scene === "toast") return setLinks([docs]);
        setLinks([copy, docs]);
        const toast = await loadToast();
        toast(`${code.label} is still in ${job.label}.`);
      });
    }
    // Static previews need the stylesheet Sonner inserts into the document head.
    const timer = setTimeout(() => setCss([...document.head.querySelectorAll("style")]
      .map((style) => style.textContent ?? "").filter((text) => text.includes("data-sonner-toaster")).join("\n")), 50);
    return () => clearTimeout(timer);
  }, [scene]);

  const from = identity.groups.get(side === "job" ? jobKey : codeKey)!;
  const controls = scene === "controls" || closed;
  const menu = controls || scene === "menu";
  const section = controls || links.length > 0 || scene === "sectionLoading" || scene === "toast";
  const close = () => setClosed(true);
  return (
    <div data-preview-stage="" data-preview-toast-frame="" className="h-[480px] bg-background">
      {section || menu ? (
        <div className="mx-auto max-w-md space-y-4 p-4">
          {menu && (
            <AddToJobItem model={model} onAdded={close} codeKey={codeKey} label="Site menu" trigger={<Button variant="secondary">Site</Button>}
              rows={[]} onPick={() => {}} />
          )}
          {section && <CodeSection model={model} onAdded={close} jobKey={jobKey} />}
        </div>
      ) : (
        <AddDialog model={model} onAdded={close} from={from} onClose={close}
          initialChoice={scene === "confirm" || scene === "error" ? side === "job" ? codeKey : jobKey : undefined} />
      )}
      {toastScene && <><style>{css}</style><Toaster /></>}
    </div>
  );
}
