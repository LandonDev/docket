import { useState } from "react";
import type { ThreadRules } from "@server/shared/rules";
import type { ThreadType } from "../lib/tcserver/types";
import { Button } from "../components/ui/button";
import { Tabs, TabsIndicator, TabsList, TabsTrigger, TABS_PILL_TRIGGER } from "../components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { cn } from "../lib/cn";
import { sessionStore, useSession } from "../lib/tcserver/store";
import { threadTuneChunk } from "../surfaces/chunks";
import { DRAFT_CHOICES, OTHER_THREAD_TYPES, THREAD_LABELS, TUNABLE, draftChoiceOf } from "../surfaces/threads/threadTypes";
import { ROW_CONTROL } from "./composerRow";
import { SlidersHorizontal } from "./icons";
import { ThreadTypeChip } from "./ThreadTypeChip";

const TuneDialog = threadTuneChunk.surface("TuneDialog");

/**
 * What an unsent code draft will be, in the composer's draft row: Chat,
 * Master or Prototype as the choice he sees (the 24px segmented switch, its
 * pill gliding), and every other type behind the one control after it. Master
 * is a chat whose first send creates it pinned (`session.create { master }`),
 * so a pick sets the draft's type and its pin together; a type from the
 * other control leaves the switch with nothing chosen and names itself
 * there, with its options after it when it has any. A pick hands the focus
 * back to the composer through `onClose`, as the row's pickers do, so he
 * picks and types.
 */
export function DraftType({
  sessionId,
  threadType,
  master,
  lead = false,
  work = false,
  onThreadTypeChange,
  onMasterChange,
  onClose,
}: {
  /** The draft, for the options of a type that has any. */
  sessionId?: string;
  threadType: ThreadType;
  master: boolean;
  /** The row's first control (a Work draft has no folder or branch before it): the track starts where a ghost
   *  control's glyph would, 8px in, so its edge sits on the `+`'s axis and never hangs left of it. */
  lead?: boolean;
  /** A Work draft: the other types' hints in Work's words. */
  work?: boolean;
  onThreadTypeChange: (type: ThreadType) => void;
  onMasterChange: (master: boolean) => void;
  onClose?: () => void;
}) {
  return (
    <>
      <Tabs
        data-draft-type
        value={draftChoiceOf(threadType, master)}
        onValueChange={(next) => {
          const choice = DRAFT_CHOICES.find((each) => each.id === next);
          if (!choice) return;
          if (choice.type !== threadType) onThreadTypeChange(choice.type);
          if (choice.master !== master) onMasterChange(choice.master);
          onClose?.();
        }}
        className={cn("shrink-0 gap-0", lead && "ms-2")}
      >
        <TabsList aria-label="Thread type" className="relative p-0.5 group-data-[orientation=horizontal]/tabs:h-6">
          <TabsIndicator />
          {DRAFT_CHOICES.map((choice) => (
            <TabsTrigger key={choice.id} value={choice.id} className={`${TABS_PILL_TRIGGER} px-2 text-xs`}>
              {choice.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <ThreadTypeChip
        value={threadType}
        types={OTHER_THREAD_TYPES}
        work={work}
        onChange={(type) => {
          onThreadTypeChange(type);
          // One state a draft: a pin left behind would come back with the next chat.
          if (master) onMasterChange(false);
        }}
        onClose={onClose}
      />
      {sessionId ? <DraftOptions sessionId={sessionId} threadType={threadType} onClose={onClose} /> : null}
    </>
  );
}

/**
 * A research draft's options, after its type (the switch's row, and the
 * plain type select of a draft with no project): the per-run rules its first
 * send carries (the thread's menu holds them once it exists, but a draft
 * has no chip to open one from). The glyph reads in the foreground while
 * the draft holds any.
 */
export function DraftOptions({ sessionId, threadType, onClose }: { sessionId: string; threadType: ThreadType; onClose?: () => void }) {
  const session = useSession(sessionId);
  const [open, setOpen] = useState(false);
  if (!session || !TUNABLE.has(threadType)) return null;
  const label = `${THREAD_LABELS[threadType]} options`;
  const close = () => {
    setOpen(false);
    onClose?.();
  };
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={label}
              data-draft-options
              className={cn(ROW_CONTROL, "shrink-0", session.threadRules && "text-foreground")}
              onPointerEnter={() => threadTuneChunk.preload()}
              onFocus={() => threadTuneChunk.preload()}
              onClick={() => setOpen(true)}
            />
          }
        >
          <SlidersHorizontal />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      {open ? <DraftTune sessionId={sessionId} threadType={threadType} onClose={close} /> : null}
    </>
  );
}

/** A draft's options dialog: the per-run rules its first send carries, saved on the draft (the code draft's glyph, a Work draft's Options row). */
export function DraftTune({ sessionId, threadType, onClose }: { sessionId: string; threadType: ThreadType; onClose: () => void }) {
  const session = useSession(sessionId);
  if (!session) return null;
  return (
    <TuneDialog
      environmentId={session.environmentId}
      title={`${THREAD_LABELS[threadType]} options`}
      thread={session.draftTitle?.trim() || "New thread"}
      initial={session.threadRules}
      workspaceId={session.workspaceId ?? null}
      onCancel={onClose}
      onSave={(rules) => {
        onClose();
        setDraftRules(sessionId, rules);
      }}
    />
  );
}

/** An unsent draft's per-run rules; the project's draft record follows them. */
function setDraftRules(id: string, threadRules: ThreadRules | null): void {
  sessionStore.mutate((prev) => prev.map((s) => (s.id === id ? { ...s, threadRules } : s)));
}
