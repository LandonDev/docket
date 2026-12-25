import { useEffect, useState } from "react";
import type { BlindFile } from "@shared/contract-modelTests";
import { opensSafely } from "@shared/fileName";
import { sizeWords } from "@shared/work/files";
import { ChevronRight } from "../../../chrome/icons";
import { openLightbox } from "../../../chrome/lightboxStore";
import { Loaded } from "../../../components/bones";
import { TruncateTip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger, DISCLOSURE_CHEVRON } from "../../../components/ui/collapsible";
import { cn } from "../../../lib/cn";
import { LOCAL_ENVIRONMENT_ID } from "../../../lib/connection/registry";
import { revealPath } from "../../../lib/fs";
import { downloadParts, openSaved } from "../../../lib/native";
import { assetHref, isWebMode } from "../../../lib/nativeWeb";
import { IS_MAC } from "../../../lib/platform";
import { refusalWords } from "../../../lib/settingsHome";
import { AgentMarkdown } from "../../../surfaces/AgentMarkdown";
import { CodeBlock } from "../../../surfaces/CodeBlock";
import { fileBytes, fileWords, type FileOf } from "./store";

const REVEAL = IS_MAC ? "Reveal in Finder" : typeof navigator !== "undefined" && /Win/.test(navigator.platform) ? "Reveal in File Explorer" : "Open containing folder";

type Of = Omit<FileOf, "file">;

/**
 * The files a letter's attempt left, a row each: a picture, words and code
 * open under their row, anything else is saved to Downloads and opened or
 * shown there. Pages are drawn by their own part and are not said here.
 */
export function FilesView({ of, files, more, lost }: { of: Of; files: readonly BlindFile[]; more: number; lost: boolean }) {
  const read = files.filter((f) => f.kept && f.kind !== "other");
  if (lost) return <p className="m-0 text-muted-foreground">Its files were not kept.</p>;
  return (
    <div className="flex min-w-0 flex-col">
      {files.map((file) => (
        <FileRow key={file.file} of={{ ...of, file: file.file }} file={file} initial={read.length === 1 && file === read[0]} />
      ))}
      {more ? <p className="m-0 pt-3 text-xs text-muted-foreground">{more} more not listed</p> : null}
    </div>
  );
}

const ROW = "flex min-h-10 w-full items-center gap-2 border-t border-border py-1.5 text-start";

function FileRow({ of, file, initial }: { of: FileOf; file: BlindFile; initial: boolean }) {
  const reads = file.kept && file.kind !== "other";
  const name = (
    <span className="flex min-w-0 flex-1 flex-col">
      <TruncateTip text={file.name}>
        <span className="truncate">{file.name}</span>
      </TruncateTip>
      {file.kept ? null : <span className="text-xs text-muted-foreground">Not kept</span>}
    </span>
  );
  const size = <span className="w-16 shrink-0 text-end text-xs tabular-nums text-muted-foreground">{file.size < 1024 ? `${file.size} B` : sizeWords(file.size)}</span>;
  if (!reads) {
    return (
      <div className={cn(ROW, "ps-5.5 first:border-t-0")}>
        {name}
        {file.kept ? <Take of={of} name={file.name} /> : null}
        {size}
      </div>
    );
  }
  return (
    <Collapsible defaultOpen={initial} className="group/file border-t border-border first:border-t-0">
      <CollapsibleTrigger className={cn(ROW, "border-t-0 hover:text-foreground")}>
        <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground group-data-open/file:rotate-90", DISCLOSURE_CHEVRON)} />
        {name}
        {size}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="pb-4 ps-5.5">{file.url ? <Picture file={file} url={file.url} /> : <Words of={of} file={file} />}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function Picture({ file, url }: { file: BlindFile; url: string }) {
  const src = assetHref(url);
  const [gone, setGone] = useState(false);
  if (gone) return <p className="m-0 text-muted-foreground">This picture cannot be drawn.</p>;
  return (
    <button
      type="button"
      aria-label={`Open ${file.name}`}
      // As wide as the row: a drawing (SVG) with no size of its own takes its width from it, and else has none.
      className="flex w-full cursor-zoom-in justify-start rounded-lg"
      onClick={(event) => openLightbox([{ environmentId: LOCAL_ENVIRONMENT_ID, name: file.name, src }], 0, event.currentTarget.getBoundingClientRect())}
    >
      <img src={src} alt={file.name} onError={() => setGone(true)} className="max-h-[60vh] min-w-0 max-w-full rounded-lg object-contain outline outline-1 -outline-offset-1 outline-image-outline" />
    </button>
  );
}

const SAMPLE = { text: ["A file's first line, as wide as most", "and its second", "", "then the rest of it, a few lines more"].join("\n"), cut: false };

function Words({ of, file }: { of: FileOf; file: BlindFile }) {
  const [words, setWords] = useState<{ text: string; cut: boolean } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const { runId, taskId, letter, file: place } = of;
  useEffect(() => {
    let live = true;
    setFailed(null);
    fileWords({ runId, taskId, letter, file: place }).then(
      (answer) => live && setWords(answer),
      (err) => live && setFailed(refusalWords(err) || "It could not be read."),
    );
    return () => {
      live = false;
    };
  }, [runId, taskId, letter, place, turn]);
  return (
    <Loaded
      data={words}
      sample={SAMPLE}
      label="Loading the file"
      failed={
        failed && !words ? (
          <div role="alert" className="flex min-h-7 items-center gap-3">
            <span className="min-w-0 flex-1 text-muted-foreground">{failed}</span>
            <Button variant="ghost" size="sm" className="-me-2.5" onClick={() => setTurn(turn + 1)}>
              Retry
            </Button>
          </div>
        ) : null
      }
    >
      {({ text, cut }) => (
        <div className="flex min-w-0 flex-col gap-2">
          {file.kind === "markdown" ? (
            <div className="text-[14px] leading-[22px]">
              <AgentMarkdown text={text} />
            </div>
          ) : (
            <CodeBlock code={text} language={/\.([a-z0-9]+)$/i.exec(file.name)?.[1] ?? ""} />
          )}
          {cut ? <p className="m-0 text-xs text-muted-foreground">Cut at 512 KB.</p> : null}
        </div>
      )}
    </Loaded>
  );
}

/** Files already in Downloads, by where they came from: a second press shows the same copy. */
const saved = new Map<string, Promise<string>>();

function save(of: FileOf, name: string): Promise<string> {
  const key = JSON.stringify([of.runId, of.taskId, of.letter, of.file]);
  let path = saved.get(key);
  if (!path) {
    path = (async () => {
      const parts = downloadParts();
      const id = await parts.begin(name.split("/").at(-1) || "file");
      try {
        await fileBytes(of, (bytes) => parts.part(id, bytes));
      } catch (err) {
        await parts.end(id, false).catch(() => null);
        throw err;
      }
      return (await parts.end(id, true)) ?? "";
    })();
    saved.set(key, path);
    path.catch(() => saved.delete(key));
  }
  return path;
}

/** Open (a kind that only shows, never one that could run) and Reveal, of a copy in his Downloads; a browser downloads it. */
function Take({ of, name }: { of: FileOf; name: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const press = (then: (path: string) => Promise<unknown> | void) => {
    setBusy(true);
    setFailed(null);
    save(of, name)
      .then(then)
      .catch((err) => setFailed(refusalWords(err) || "It could not be saved."))
      .finally(() => setBusy(false));
  };
  const web = isWebMode();
  return (
    <span className="flex min-w-0 shrink-0 items-center gap-1">
      {failed ? (
        <TruncateTip text={failed}>
          <span role="alert" className="min-w-0 truncate text-xs text-destructive">{failed}</span>
        </TruncateTip>
      ) : null}
      {web ? (
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => press(() => undefined)}>
          Download
        </Button>
      ) : (
        <>
          {opensSafely(name) ? (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => press(openSaved)}>
              Open
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => press(revealPath)}>
            {REVEAL}
          </Button>
        </>
      )}
    </span>
  );
}
