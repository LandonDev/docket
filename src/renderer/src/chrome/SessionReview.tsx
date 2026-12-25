import { failureReason } from "../lib/threadActionFailure";
import { sessionStore } from "../lib/tcserver/store";
import { COMPOSER_SURFACE } from "./ComposerBar";
import { ChevronRight } from "./icons";
import { BusyLabel, Button } from "../components/ui/button";
import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import {
  keepSessionChanges,
  sessionCheckpointStatus,
  subscribeCheckpointChanged,
  undoSessionChanges,
  type CheckpointFile,
} from "../lib/checkpoint";
import { invalidateProjectFiles } from "../lib/fileIndex";
import { checkoutNames, showRepoHolding } from "../lib/openedRepos";
import { invalidateWatchedFiles } from "../lib/fileWatch";
import { basename, notifyGitChanged, revealPath, subscribeGitChanged } from "../lib/fs";
import { copyText } from "../lib/clipboard";
import { LOCAL_ENVIRONMENT_ID } from "../lib/connection/registry";
import { REVEAL_LABEL } from "../lib/platform";
import { Counts } from "../surfaces/transcript/Counts";
import { confirmAction } from "./ConfirmDialog";
import { FileTypeIcon } from "./FileTypeIcon";
import { loadToast } from "./toastSync";

export const STATUS_DEBOUNCE_MS = 500;

type Props = {
  sessionId: string;
  cwd: string;
  enabled?: boolean;
  busy?: boolean;
  onOpenDiff: (path?: string) => void;
};

export function SessionReview({
  sessionId,
  cwd,
  enabled = true,
  busy = false,
  onOpenDiff,
}: Props) {
  const environmentId = sessionStore.environmentOf(sessionId);
  const [files, setFiles] = useState<CheckpointFile[]>([]);
  const [acting, setActing] = useState<"keep" | "undo" | null>(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  const leftRef = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    if (!environmentId || !cwd || cwd === "~") {
      setFiles([]);
      return;
    }
    void sessionCheckpointStatus(environmentId, sessionId)
      .then((status) => {
        leftRef.current = status.left ?? 0;
        setFiles(status.files);
      })
      .catch(() => setFiles([]));
  }, [environmentId, sessionId, cwd]);

  // What changed while the strip was parked or a turn ran is asked on the
  // next show; a show with nothing changed asks nothing.
  const staleRef = useRef(true);
  const askedRef = useRef<typeof load | null>(null);
  const live = enabled && !busy;
  useEffect(() => {
    if (busy) staleRef.current = true; // a turn's changes are asked when it ends
    // One trailing status per burst: a settle, the host's checkpoint-changed
    // and the git-changed signals it sets off all land within the window,
    // and each status is a git child on the host's review lane.
    let timer: number | null = null;
    const changed = () => {
      if (!live) {
        staleRef.current = true;
        return;
      }
      if (timer != null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        staleRef.current = false;
        askedRef.current = load;
        load();
      }, STATUS_DEBOUNCE_MS);
    };
    if (live && (staleRef.current || askedRef.current !== load)) changed();
    const unsubReview = subscribeCheckpointChanged((id) => {
      if (id === sessionId) changed();
    });
    const unsubGit = subscribeGitChanged(() => {
      if (filesRef.current.length > 0) changed();
    }, cwd);
    const onResume = () => {
      if (filesRef.current.length > 0) changed();
    };
    window.addEventListener("focus", onResume);
    document.addEventListener("visibilitychange", onResume);
    return () => {
      if (timer != null) window.clearTimeout(timer);
      window.removeEventListener("focus", onResume);
      document.removeEventListener("visibilitychange", onResume);
      unsubReview();
      unsubGit();
    };
  }, [live, busy, load, sessionId, cwd]);

  if (files.length === 0) return null;

  const run = async (action: "keep" | "undo") => {
    if (busy || acting != null || !environmentId) return;
    const root = rootRef.current;
    // Read before the pressed button disables (which drops its focus).
    const hadFocus = !!root && root.contains(document.activeElement);
    const input = root
      ?.closest("[data-composer]")
      ?.querySelector<HTMLElement>("[data-composer-input]");
    const previous = filesRef.current.map((file) => file.path);
    if (action === "undo") {
      const one = previous.length === 1;
      // Files of more than one repo: the names, since Undo reaches past the one on screen.
      const names = checkoutNames(sessionId, previous);
      const where = names.length > 1 ? `In ${names.slice(0, -1).join(", ")} and ${names.at(-1)}. ` : "";
      const left = leftRef.current;
      const stays = left ? ` ${left} more ${left === 1 ? "file it changed stays as it is" : "files it changed stay as they are"}, since your own work may be in ${left === 1 ? "it" : "them"}.` : "";
      const ok = await confirmAction({
        title: one
          ? `Undo ${basename(filesRef.current[0]?.relative ?? "")}?`
          : `Undo ${previous.length} files?`,
        body:
          (one
            ? "It goes back to before this thread changed it."
            : `${where}They go back to before this thread changed them.`) + stays,
        action: "Undo",
        danger: true,
      });
      if (!ok) return;
    }
    setActing(action);
    try {
      const status =
        action === "keep"
          ? await keepSessionChanges(environmentId, sessionId)
          : await undoSessionChanges(environmentId, sessionId);
      leftRef.current = status.left ?? 0;
      setFiles(status.files);
      notifyGitChanged();
      invalidateWatchedFiles(previous);
      invalidateProjectFiles(cwd);
      // The strip leaves with nothing to keep; a keyboard user lands back
      // in the composer's field rather than on the page.
      if (status.files.length === 0 && hadFocus) input?.focus();
      const { kept, left = 0 } = status;
      if (kept || (action === "undo" && left)) {
        const here = environmentId === LOCAL_ENVIRONMENT_ID;
        const stayed = left ? `${left === 1 ? "1 file changed just now and stays as it is" : `${left} files changed just now and stay as they are`}.` : "";
        void loadToast().then((toast) =>
          toast(left >= previous.length ? "Nothing undone" : "Undone", {
            description: [stayed, kept && "The files as they were are kept for 30 days."].filter(Boolean).join(" "),
            ...(kept ? { action: { label: here ? REVEAL_LABEL : "Copy path", onClick: () => void (here ? revealPath(kept) : copyText(kept)) } } : {}),
          }),
        );
      }
    } catch (e) {
      const description = failureReason(e) || undefined;
      void loadToast().then((toast) =>
        toast.error(action === "undo" ? "Couldn't undo" : "Couldn't keep it", {
          description,
        }),
      );
      load();
    } finally {
      setActing(null);
    }
  };

  return (
    <SessionReviewView
      files={files}
      busy={busy}
      acting={acting}
      onReview={(path) => {
        showRepoHolding(sessionId, path ? [path] : files.map((file) => file.path));
        onOpenDiff(path);
      }}
      rootRef={rootRef}
      onUndo={() => void run("undo")}
      onKeep={() => void run("keep")}
    />
  );
}

type ViewProps = {
  files: CheckpointFile[];
  busy: boolean;
  acting: "undo" | "keep" | null;
  onReview: (path?: string) => void;
  onUndo: () => void;
  onKeep: () => void;
  rootRef?: Ref<HTMLDivElement>;
};

/** The strip on the composer's top edge: what the thread changed since the
 *  last Keep, as a name or a file count with its line counts (opening the
 *  diff pane), then Undo and Keep. Nothing while there is nothing to keep. */
export function SessionReviewView({
  files,
  busy,
  acting,
  onReview,
  onUndo,
  onKeep,
  rootRef,
}: ViewProps) {
  const first = files[0];
  if (!first) return null;
  const one = files.length === 1;
  const name = basename(first.relative);
  const adds = files.reduce((sum, file) => sum + file.additions, 0);
  const dels = files.reduce((sum, file) => sum + file.deletions, 0);
  const label = one ? name : `${files.length} files`;
  const disabled = busy || acting != null;
  return (
    <div ref={rootRef} className="px-2">
      <div
        className={`flex h-8 items-center gap-1 rounded-t-xl border-b-0 px-1 ${COMPOSER_SURFACE}`}
        data-session-review
      >
        <Button
          variant="ghost"
          size="xs"
          aria-label={`Review changes: ${label}`}
          onClick={() => (one ? onReview(first.path) : onReview())}
          className="min-w-0 flex-1 justify-start gap-1 font-normal"
        >
          {one ? (
            <>
              {/* The icon pack writes its own `title`; no tooltip here. */}
              <span aria-hidden className="pointer-events-none me-1 flex">
                <FileTypeIcon name={name} isDir={false} size={14} />
              </span>
              <span className="min-w-0 truncate text-xs text-foreground">
                {name}
              </span>
            </>
          ) : (
            <span className="truncate text-xs text-muted-foreground">
              {label}
            </span>
          )}
          <Counts added={adds} removed={dels} className="text-xs" />
          <ChevronRight className="ms-1 size-3 text-muted-foreground" />
        </Button>
        <StripAction
          word="Undo"
          running={acting === "undo"}
          disabled={disabled}
          onClick={onUndo}
        />
        <StripAction
          word="Keep"
          running={acting === "keep"}
          disabled={disabled}
          onClick={onKeep}
        />
      </div>
    </div>
  );
}

function StripAction({
  word,
  running,
  disabled,
  onClick,
}: {
  word: string;
  running: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="xs"
      disabled={disabled}
      aria-busy={running || undefined}
      onClick={onClick}
      className="text-muted-foreground hover:text-foreground"
    >
      <BusyLabel busy={running} label={word} />
    </Button>
  );
}
