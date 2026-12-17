import { lazy, Suspense } from "react";
import { ModalBody, ModalPanel } from "../../../chrome/Modal";
import { Search } from "../../../chrome/icons";
import { Bones } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Dialog } from "../../../components/ui/dialog";
import { useGitFileStatuses } from "../../../hooks/useGitFileStatuses";
import { pickersChunk } from "../../../surfaces/chunks";
import type { CodeGroup } from "../../identity";
import type { RailActions } from "../../ports";
import { reachable, type Checkout } from "./RepoChanges";

const FileTree = lazy(() => import("../../../chrome/FileTree").then(m => ({ default: m.FileTree })));
const FilePicker = pickersChunk.surface("FilePicker");

export function RepoFiles({ repo, target, picker, rail, close }: {
  repo: CodeGroup; target: Checkout; picker: boolean; rail: RailActions; close(): void;
}) {
  const { cwd, environmentId } = target;
  const gitStatuses = useGitFileStatuses(cwd, !picker);
  const open: RailActions["onOpenFile"] = (path, navigation, options) => {
    if (!reachable(repo, target)) return;
    close();
    rail.onOpenFile(path, navigation, { ...options, environmentId });
  };
  // A different repo cannot use the shell's picker bound to the focused pane.
  if (picker) return <FilePicker open cwd={cwd} onOpenFile={open} onClose={close} />;
  return (
    <Dialog open onOpenChange={next => { if (!next) close(); }}>
      <ModalPanel title={"Files in " + repo.label} className="h-[min(640px,85dvh)] max-w-[calc(100%-1rem)] sm:max-w-[480px]">
        <ModalBody className="min-h-0 flex-1 gap-1 px-2">
          {rail.onOpenFilesSearch && (
            <Button size="sm" variant="ghost" className="self-start" onClick={() => {
              if (!reachable(repo, target)) return;
              close();
              rail.onOpenFilesSearch?.();
            }}>
              <Search />Find in Files
            </Button>
          )}
          <Suspense fallback={<Bones label="Loading files">
            {["Source", "Components", "README.md"].map(name => <div key={name} className="h-7 px-3 text-[13px]">{name}</div>)}
          </Bones>}>
            <FileTree key={cwd} cwd={cwd} gitStatuses={gitStatuses} onOpenFile={open}
              onFileMoved={rail.onFileMoved} onFileDeleted={rail.onFileDeleted} />
          </Suspense>
        </ModalBody>
      </ModalPanel>
    </Dialog>
  );
}
