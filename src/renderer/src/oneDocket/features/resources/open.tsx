import { change, failed, SavedReader } from "./actions";
import type { ResourceView, ShownAt } from "@shared/contract-resources-made";
import { useEffect, useState, useSyncExternalStore } from "react";
import { clockWords } from "@shared/etaWords";
import type { CanvasSource } from "@shared/work";
import { Modal } from "../../../chrome/Modal";
import { Region } from "../../../components/bones";
import { loadToast } from "../../../components/ui/toaster";
import { readFile } from "../../../lib/tcserver/commands";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { workErrorWords } from "../../../lib/workErrorWords";
import { AgentMarkdown } from "../../../surfaces/AgentMarkdown";
import { openInFiles } from "../../../work/files/openFrom";
import type { FramePorts } from "../../ports";
import { openBoard } from "./board/store";
import { bodyOf, type Made } from "./model";
import { showPage } from "./page";
import type { PageWords } from "./PageAbout";
import { showSet } from "./pictures/PictureSet";

/**
 * A row opens in the viewer its kind has today (docs/agents/resources.md "Opening"): a page in the page reader (page.tsx), looks
 * in their prototype thread, a plan or a report in the markdown reader below, a Work document, sheet or deck in its
 * job's Files. A board a thread made opens beside that thread: the route moves to the thread first, and the board
 * keeps to it (board/store.ts); his own board covers the pane.
 */
export function openMade(row: Made, ports: Pick<FramePorts, "openThread" | "identity">): void {
  if (row.kind === "board") {
    const { sessionId, title, provider, model } = row.by;
    openBoard({ environmentId: row.environmentId, id: row.id, title: row.title, madeAt: row.madeAt, ...(sessionId ? { thread: { sessionId, title, provider, model } } : {}) });
    if (sessionId) ports.openThread({ host: ports.identity.wireHost(row.environmentId), sessionId });
    return;
  }
  const open = row.open;
  switch (open.at) {
    case "saved":
    case "page":
      void change<ResourceView>(row.environmentId, { act: "open", id: row.id }).then((value) => {
        if ("page" in value) showPage({ environmentId: row.environmentId, ...value.page, made: madeWords(row), kit: value.page.kit > 0, ...wordsOf(value, row, ports) });
        else if ("workspaceId" in value) openMade({ ...row, open: { at: "work", ...value } }, ports);
        else if ("set" in value) showSet(row.environmentId, value.set, row.title);
        else showMarkdown({ environmentId: row.environmentId, path: row.id, title: row.title, value, ...("html" in value ? { made: madeWords(row), ...wordsOf(value, row, ports) } : {}) });
      }, (err: unknown) => {
        // A page with no filed copy, on a computer that knows it only by its thread: the live page says why it cannot be shown.
        if (open.at === "page") showPage({ environmentId: row.environmentId, sessionId: open.sessionId, pageId: open.pageId, title: row.title, made: madeWords(row), kit: false });
        else failed(err);
      });
      return;
    case "looks":
      return ports.openThread({ host: ports.identity.wireHost(row.environmentId), sessionId: open.sessionId });
    case "markdown":
      return showMarkdown({ environmentId: row.environmentId, path: open.path, title: row.title });
    case "work": {
      const said = (err: unknown): void => void loadToast().then((toast) => toast.error("It did not open", { description: workErrorWords(err) || undefined }));
      const workspace = workspaceStore.getSnapshot().workspaces.find((w) => w.id === open.workspaceId && w.environmentId === row.environmentId);
      if (!workspace) return said(new Error("Turn on Work to open this."));
      void openInFiles(workspace, { ref: open.source as CanvasSource, name: row.title }).catch(said);
    }
  }
}

/** What a master's page was about, and the way to where it was shown, as its host answered them. */
const wordsOf = ({ about, at }: ShownAt, row: Made, ports: Pick<FramePorts, "openThread" | "identity">): PageWords => ({
  ...(about ? { about } : {}),
  ...(at ? { show: () => ports.openThread({ host: ports.identity.wireHost(row.environmentId), sessionId: at.sessionId }, at.seq) } : {}),
});

/** Who made a page and when, under its title in the reader. */
const madeWords = (row: Made): string => `${row.by.title}, ${clockWords(row.madeAt, Date.now())}`;

/* ---------------------------------------------------------------- the markdown reader */

type Reading = { environmentId: string; path: string; title: string; value?: ResourceView; made?: string } & PageWords;
let reading: Reading | null = null;
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((f) => f());
const subscribe = (f: () => void): (() => void) => (listeners.add(f), () => void listeners.delete(f));

function showMarkdown(next: Reading): void {
  reading = next;
  emit();
}
function closeMarkdown(): void {
  reading = null;
  emit();
}

/** A plan or a report, read in the window's markdown in the app's large dialog. Mounted once by the Resources screen. */
export function MarkdownReader() {
  const shown = useSyncExternalStore(subscribe, () => reading);
  const [text, setText] = useState<{ path: string; text: string | null } | null>(null);
  useEffect(() => {
    if (!shown || shown.value) return;
    let alive = true;
    void readFile(shown.environmentId, shown.path).then(
      (content) => alive && setText({ path: shown.path, text: content }),
      () => alive && setText({ path: shown.path, text: null }),
    );
    return () => {
      alive = false;
    };
  }, [shown]);
  if (!shown) return null;
  if (shown.value) return <SavedReader title={shown.title} value={shown.value} made={shown.made} about={shown.about} show={shown.show} close={closeMarkdown} />;
  const read = text?.path === shown.path ? text : null;
  return (
    <Modal onClose={closeMarkdown} title={shown.title} size="lg" className="h-[calc(100vh-4rem)] sm:max-w-[min(960px,calc(100%-2rem))]">
      {/* The dialog's own body scrolls. The file starts under its title on the title's edge, and does not say the title again. */}
      <Region loading={!read} label="Loading" className="px-5 pt-4 pb-5" bones={<AgentMarkdown text={"A first paragraph of the file, long enough to wrap onto a second line of the dialog.\n\n## A section\n\nMore words."} />}>
        {read?.text != null ? <AgentMarkdown text={bodyOf(read.text, shown.title)} /> : <p className="text-[13px] text-muted-foreground">This file is out of reach.</p>}
      </Region>
    </Modal>
  );
}
