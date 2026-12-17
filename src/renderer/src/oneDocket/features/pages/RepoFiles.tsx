import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ModalBody, ModalPanel } from "../../../chrome/Modal";
import { Bones } from "../../../components/bones";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { Dialog } from "../../../components/ui/dialog";
import { useGitFileStatuses } from "../../../hooks/useGitFileStatuses";
import { keyHint, modKey } from "../../../lib/keys";
import { pickersChunk } from "../../../surfaces/chunks";
import type { CodeGroup } from "../../identity";
import type { RailActions } from "../../ports";
import { reachable, type Checkout } from "./RepoChanges";

const FileTree = lazy(() => import("../../../chrome/FileTree").then(m => ({ default: m.FileTree })));
const FilePicker = pickersChunk.surface("FilePicker");

type Props = {
  repo: CodeGroup; target: Checkout; picker: boolean; rail: RailActions; goToFile(): void; close(): void;
};

export function RepoFiles({ repo, target, picker, rail, close, goToFile }: Props) {
  const { cwd, environmentId } = target;
  const gitStatuses = useGitFileStatuses(cwd, !picker);
  const open: RailActions["onOpenFile"] = (path, navigation, options) => {
    if (!reachable(repo, target)) return;
    close();
    rail.onOpenFile(path, navigation, { ...options, environmentId });
  };
  function go() {
    if (reachable(repo, target)) goToFile();
  }
  function find() {
    if (!reachable(repo, target)) return;
    close();
    rail.onOpenFilesSearch?.();
  }
  // A different repo cannot use the shell's picker bound to the focused pane.
  if (picker) return <FilePicker open cwd={cwd} onOpenFile={open} onClose={close} />;
  return (
    <Dialog open onOpenChange={next => { if (!next) close(); }}>
      <ModalPanel title={"Files in " + repo.label} className="h-[min(640px,85dvh)] max-w-[calc(100%-1rem)] sm:max-w-[480px]"
        onKeyDown={event => {
          if (!modKey(event) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "p") return;
          event.preventDefault();
          go();
        }}>
        <ModalBody className="min-h-0 flex-1 gap-0 px-2">
          <Suspense fallback={<Bones label="Loading files">
            {["Source", "Components", "README.md"].map(name => <div key={name} className="h-7 px-3 text-[13px]">{name}</div>)}
          </Bones>}>
            <TreeTools go={go} find={rail.onOpenFilesSearch && find}>
              <FileTree key={cwd} cwd={cwd} gitStatuses={gitStatuses} onOpenFile={open}
                onFileMoved={rail.onFileMoved} onFileDeleted={rail.onFileDeleted} />
            </TreeTools>
          </Suspense>
        </ModalBody>
      </ModalPanel>
    </Dialog>
  );
}

// The tree owns the toolbar and its write controls. Put both searches in
// its leading slot once the lazy tree mounts, in keyboard and visual order.
function TreeTools({ go, find, children }: { go(): void; find?: () => void; children: React.ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<HTMLElement>();
  useLayoutEffect(() => {
    const top = body.current?.querySelector('[data-slot="section-top"]');
    if (!top) return;
    const start = document.createElement("div");
    start.className = "me-auto flex min-w-0 gap-1";
    top.prepend(start);
    setSlot(start);
    return () => start.remove();
  }, []);
  const tools = (
    <>
      <Tip label="Go to file" shortcut={keyHint("mod+P")}>
        <Button size="sm" variant="ghost" className="px-1" onClick={go}>Go to file</Button>
      </Tip>
      {find && <Button size="sm" variant="ghost" className="px-1" onClick={find}>Find in Files</Button>}
    </>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col" ref={body}>
      {slot ? createPortal(tools, slot) : <div className="flex">{tools}</div>}
      {children}
    </div>
  );
}
