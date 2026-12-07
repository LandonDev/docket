// bun run ui:preview src/renderer/src/chrome/DesignSystemDialog.fixtures.tsx#DesignSystemPreview --shot --fresh
// Export DesignSystemPreview. A workspace's design system: filled, read from the repo, nothing found, a size refused.
import { useEffect, useState } from "react";
import type { DesignSystem } from "@server/shared/designSystem";
import { answerAs } from "../work/kit.preview";
import { workspaceStore } from "../lib/tcserver/workspaces";
import type { WorkspaceMeta } from "../lib/tcserver/types";
import { DesignSystemDialog } from "./DesignSystemDialog";
import { guideWorkspace, ignorePreviewAction as noop, previewPending } from "./previewDialogData";

const KOBRA: DesignSystem = {
  name: "Kobra on Base UI",
  docs: ["docs/DESIGN.md", "src/renderer/src/components/README.md"],
  addon: "kobra",
  preview: "bun run ui:preview",
  sizes: [
    { name: "Desktop", width: 1280, height: 800 },
    { name: "Phone", width: 390, height: 844 },
  ],
  themes: [
    { name: "Light", scheme: "light" },
    { name: "Dark", scheme: "dark", query: "theme=dark" },
  ],
};

const STATES = ["filled", "reading", "none", "refused"] as const;
type State = (typeof STATES)[number];

export function DesignSystemPreview({ state = "filled" }: { state?: State }) {
  const workspace: WorkspaceMeta = { ...guideWorkspace, designSystem: state === "filled" || state === "refused" ? KOBRA : null };
  useState(() => {
    answerAs((method) => (method === "workspace.detectDesignSystem" ? (state === "reading" ? previewPending : null) : previewPending));
    workspaceStore.hydrate([{ environmentId: "local", workspaces: [workspace], projects: [] }]);
  });
  useEffect(() => {
    if (state !== "refused") return;
    // The dialog's portal lands after this effect, and the page holds every fixture: this one's dialog is the last.
    setTimeout(() => {
      const width = [...document.querySelectorAll<HTMLInputElement>('[aria-label="Phone width"]')].at(-1);
      if (!width) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(width, "100");
      width.dispatchEvent(new window.Event("input", { bubbles: true }));
      setTimeout(() => width.closest("form")?.querySelector<HTMLButtonElement>("[data-dialog-confirm]")?.click(), 50);
    }, 50);
  }, [state]);
  return <DesignSystemDialog workspace={workspace} onClose={noop} />;
}

export default STATES.map((state) => ({ name: state, props: { state } }));
