import { useMemo, useState, useSyncExternalStore } from "react";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbSeparator } from "@renderer/components/ui/breadcrumb";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import { ItemButton, ItemContent, ItemMedia, ItemTitle } from "@renderer/components/ui/item";
import { Region } from "@renderer/components/bones";
import { registry, useEnvironments } from "../lib/connection";
import { useHostRead } from "../lib/connection/hostRead";
import { NO_ANSWER } from "../lib/connection/openRead";
import { dialogErrorWords } from "../lib/dialogErrorWords";
import { listDir, type FsEntry } from "../lib/fs";
import { nameInLine } from "../lib/hostWords";
import { closeFolderLook, folderLook, onFolderLook, type FolderLook as Look } from "../lib/links/folderLook";
import { pressLink } from "../lib/links/press";
import { ErrorLine } from "./ConfirmDialog";
import { FileText, Folder } from "./icons";
import { Modal, ModalBody, useModalClose } from "./Modal";

/** A linked folder that is too big to copy here, looked at on its own computer: a press walks in, or opens a file as its link would. */
export function FolderLookHost() {
  const look = useSyncExternalStore(onFolderLook, folderLook);
  const environments = useEnvironments();
  if (!look) return null;
  const name = environments.find((e) => e.id === look.folder.host)?.name;
  const on = name ? nameInLine(name) : "another computer";
  return (
    <Modal key={`${look.folder.host}\n${look.folder.path}`} onClose={closeFolderLook} title={look.folder.name} description={look.tooBig ? `On ${on}, too big to copy here` : `On ${on}`} size="md">
      <Contents look={look} on={on} />
    </Modal>
  );
}

const SAMPLE: readonly FsEntry[] = [
  { name: "pictures", path: "sample:/1", isDir: true, ignored: false },
  { name: "results", path: "sample:/2", isDir: true, ignored: false },
  { name: "summary of the run.md", path: "sample:/3", isDir: false, ignored: false },
  { name: "index.html", path: "sample:/4", isDir: false, ignored: false },
];
const noop = () => {};
/** The rows drawn at once: a folder too big to copy can hold tens of thousands. */
const MOST = 1000;

function Rows({ entries, onPick }: { entries: readonly FsEntry[]; onPick: (entry: FsEntry) => void }) {
  return (
    <div className="flex flex-col p-1">
      {entries.map((entry) => (
        <ItemButton key={entry.path} size="xs" onClick={() => onPick(entry)} className="rounded-sm text-start hover:bg-foreground/5">
          <ItemMedia>{entry.isDir ? <Folder className="size-3.5" /> : <FileText className="size-3.5" />}</ItemMedia>
          <ItemContent className="min-w-0">
            <ItemTitle className="max-w-full font-normal">
              <span className="truncate">{entry.name}</span>
            </ItemTitle>
          </ItemContent>
        </ItemButton>
      ))}
    </div>
  );
}

function Contents({ look, on }: { look: Look; on: string }) {
  const close = useModalClose();
  const { host, path, name } = look.folder;
  const [trail, setTrail] = useState([{ name, path }]);
  const at = trail.at(-1)!;
  const link = useMemo(() => registry.linkOf(host), [host]);
  const read = useHostRead(link, () => listDir(host, at.path), at.path);
  const [retrying, setRetrying] = useState(false);
  const entries = read.value;

  const pick = (entry: FsEntry) => {
    if (entry.isDir) return setTrail([...trail, { name: entry.name, path: entry.path }]);
    const open = () => pressLink({ path: entry.path, computer: host, onOpenFile: look.onOpenFile });
    if (close) close(() => (closeFolderLook(), open()));
    else open();
  };
  const retry = () => {
    setRetrying(true);
    void read.retry().finally(() => setRetrying(false));
  };

  return (
    <ModalBody className="min-h-0 gap-3">
      {trail.length > 1 ? (
        <Breadcrumb aria-label="Folder" className="-mx-2">
          <BreadcrumbList>
            {trail.map((step, i) => {
              const last = i === trail.length - 1;
              return (
                <BreadcrumbItem key={step.path}>
                  {i > 0 ? <BreadcrumbSeparator /> : null}
                  <BreadcrumbLink onClick={() => setTrail(trail.slice(0, i + 1))} aria-current={last ? "location" : undefined} className={last ? "text-foreground" : undefined}>
                    {step.name}
                  </BreadcrumbLink>
                </BreadcrumbItem>
              );
            })}
          </BreadcrumbList>
        </Breadcrumb>
      ) : null}
      {read.error && !entries ? (
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <ErrorLine error={read.error === NO_ANSWER ? `${on.charAt(0).toUpperCase()}${on.slice(1)} did not answer` : dialogErrorWords(new Error(read.error), on)} />
          </div>
          <Button variant="secondary" size="sm" className="-my-1.5 shrink-0" disabled={retrying} focusableWhenDisabled={retrying} onClick={retry}>
            <BusyLabel busy={retrying} label="Retry" />
          </Button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-col rounded-lg border border-border" data-folder-look>
          <Region loading={!entries} label="Loading folder" className="min-h-0" bones={() => <Rows entries={SAMPLE} onPick={noop} />}>
            {!entries ? null : entries.length === 0 ? (
              <p className="px-3 py-3 text-xs text-muted-foreground">Empty folder</p>
            ) : (
              <div className="max-h-96 min-h-0 overflow-x-hidden overflow-y-auto [--scrollbar-inset:var(--radius-lg)]">
                <Rows entries={entries.slice(0, MOST)} onPick={pick} />
                {entries.length > MOST ? <p className="px-3 pb-3 text-xs text-muted-foreground">{(entries.length - MOST).toLocaleString("en-US")} more not shown</p> : null}
              </div>
            )}
          </Region>
        </div>
      )}
    </ModalBody>
  );
}
