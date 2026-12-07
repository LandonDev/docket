import { CanvasSourceSchema, CHIP_NOUN, type CanvasSource, type ChipKind } from "@shared/work";
import type { SentChip } from "./sentChipsOf";
import { sessionStore } from "../../lib/tcserver/store";
import { useProjects } from "../../lib/tcserver/workspaces";
import { openWorkView, type OpenWorkView } from "../../lib/workSwitch";
import { loadToast } from "../../components/ui/toaster";
import { TruncateTip } from "../../components/tip";
import { Layers } from "../../chrome/icons";
import { CHIP_GLYPH } from "./ComposerChips";
import { openHeld } from "./held";
import { openItem } from "./store";

/**
 * What a sent message was about, in its bubble over his words
 * (docs/DESIGN.md "A chip in the composer"): the composer's chips as they
 * went, each a 24px chip with its kind's glyph and label. A chip that names
 * something this window can show opens it: a canvas item or a LifeOS
 * document in the thread's pane, a held act in the Outbox, a task, mail or
 * event in its workspace's view, a project or a project's card in the Projects
 * view, a person on their page in People, a file or a form beside the chat. One that
 * names nothing to open (a selection's file) is a label.
 */

const KIND_OF_NOUN = new Map<string, ChipKind>(Object.entries(CHIP_NOUN).map(([kind, noun]) => [noun, kind as ChipKind]));
const VIEW_OF_TABLE: Record<string, string> = { tasks: "tasks", mailThreads: "mail", events: "agenda" };

/** What a chip's reference opens, or null for one with nothing to open here. */
export function openerOf(chip: SentChip, at: { environmentId: string; sessionId: string; workspaceId: string | null }): (() => Promise<unknown> | void) | null {
  // A file opens beside the chat it was sent in, as Open beside chat… opens it (work/beside); its reference is the
  // source `canvas_open` takes, as JSON. A Microsoft form opens the same way, by its own source. A thread with no
  // job's pane to take it (a Work Chat) opens it in a Files tab of the workspace, as before.
  if (KIND_OF_NOUN.get(chip.noun) === "file" || KIND_OF_NOUN.get(chip.noun) === "msform") {
    const source = fileSourceOf(chip.ref);
    const workspaceId = at.workspaceId;
    if (!source || !workspaceId) return null;
    return () =>
      import("../beside/open").then(async (m) => {
        const beside = m.besideAtOf(at.sessionId);
        if (beside) return void (await m.openBeside(beside, { ref: source, name: chip.label }, chip.label));
        const { openInFiles } = await import("../files/openFrom");
        await openInFiles({ id: workspaceId, environmentId: at.environmentId }, { ref: source, name: chip.label });
      });
  }
  const [head, table, id, ...more] = chip.ref.split(" ");
  if (!id || more.length > 0) return null;
  if (head === "LifeOS" && table === "docs") return () => openItem(at.environmentId, at.sessionId, { kind: "document", source: { at: "lifeos", table: "docs", id }, title: chip.label });
  // A project and a project's card open in the Projects view, on the project's page and the task's own.
  if (head === "LifeOS" && table === "projects" && at.workspaceId) return () => openWorkView({ workspaceId: at.workspaceId!, view: "projects", project: id });
  if (head === "LifeOS" && table === "tasks" && KIND_OF_NOUN.get(chip.noun) === "card" && at.workspaceId) return () => openWorkView({ workspaceId: at.workspaceId!, view: "projects", task: id });
  // A person opens on their page in People.
  if (head === "LifeOS" && table === "people" && at.workspaceId) return () => openWorkView({ workspaceId: at.workspaceId!, view: "people", person: id });
  // A mail opens in Mail's reader, on that mail.
  if (head === "LifeOS" && table === "mailThreads" && at.workspaceId) return () => openWorkView({ workspaceId: at.workspaceId!, view: "mail", mail: id });
  // A conversation opens in Messages, on that conversation.
  if (head === "LifeOS" && table === "chats" && at.workspaceId) return () => openWorkView({ workspaceId: at.workspaceId!, view: "messages", chat: id });
  if (head === "LifeOS" && VIEW_OF_TABLE[table] && at.workspaceId) return () => openWorkView({ workspaceId: at.workspaceId!, view: VIEW_OF_TABLE[table], ...(table === "tasks" ? { task: id } : {}) });
  if (head === "canvas" && table === "item") return () => openItem(at.environmentId, at.sessionId, { itemId: id });
  if (head === "Work" && table === "outbox") return () => openHeld({ at: "host", id }, at.environmentId);
  if (head === "Work" && table === "routines" && at.workspaceId) return () => openWorkView({ workspaceId: at.workspaceId!, view: "routines" });
  // A poll or a booking page opens Scheduling on it, as its search hit does (`at`: "poll:<id>", "page:<id>").
  if (head === "Work" && table === "meet" && at.workspaceId) return () => openWorkView(schedulingAt(at.workspaceId!, id));
  return null;
}

/** Scheduling in a job, standing on a poll or a page: the open shape meet's search hit gives (work/meet/search.ts `meetHit`). */
export const schedulingAt = (workspaceId: string, at: string): OpenWorkView => ({ workspaceId, view: "scheduling", at });

/** A file chip's reference read back: the source it was written as, or null for words that are not one. */
function fileSourceOf(ref: string): CanvasSource | null {
  try {
    const got = CanvasSourceSchema.safeParse(JSON.parse(ref));
    return got.success ? got.data : null;
  } catch {
    return null;
  }
}

const CHIP = "flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md bg-muted px-2 text-xs text-foreground";

export function SentChips({ chips, sessionId, environmentId }: { chips: readonly SentChip[]; sessionId: string; environmentId: string }) {
  const projects = useProjects();
  const meta = sessionStore.metaOf(sessionId);
  const workspaceId = (meta?.projectId ? projects.find((p) => p.id === meta.projectId)?.workspaceId : null) ?? meta?.workspaceId ?? null;
  return (
    <ul data-sent-chips aria-label="About" className="flex flex-wrap gap-1">
      {chips.map((chip, index) => {
        const kind = KIND_OF_NOUN.get(chip.noun);
        const Glyph = (kind && CHIP_GLYPH[kind]) || Layers;
        const open = openerOf(chip, { environmentId, sessionId, workspaceId });
        const body = (
          <>
            <Glyph className="size-3 shrink-0 text-muted-foreground" />
            <TruncateTip text={chip.label}>
              <span className="min-w-0 truncate">{chip.label}</span>
            </TruncateTip>
          </>
        );
        return (
          <li key={`${index}:${chip.ref}`} data-chip={kind ?? chip.noun} className="flex min-w-0">
            {open ? (
              <button
                type="button"
                className={`${CHIP} cursor-default transition-[background-color,scale] duration-(--dur-fast) ease-(--ease-out) hover:bg-accent active:scale-[0.96]`}
                onClick={() =>
                  void Promise.resolve()
                    .then(open)
                    .catch(async () => (await loadToast()).error(`Couldn't open the ${chip.noun}`))
                }
              >
                {body}
              </button>
            ) : (
              <span className={CHIP}>{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
