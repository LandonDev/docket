import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { DialogFooter } from "../../chrome/ConfirmDialog";
import { Search } from "../../chrome/icons";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { PickerNote } from "../../chrome/PickerDialog";
import { SectorDot, WorkspaceGlyph, workspaceLook } from "../../chrome/WorkspaceGlyph";
import { Checkbox } from "../../components/ui/checkbox";
import { GroupInput, InputGroup } from "../../components/ui/input";
import { MENU_ROW } from "../../components/ui/menu-row";
import { ROW_PRESS } from "../../components/ui/press";
import { useLockOverscroll } from "../../hooks/useLockOverscroll";
import { cn } from "../../lib/cn";
import { useEnvironments } from "../../lib/connection/status";
import { aliasKeys } from "../../lib/linkedRail";
import { useWorkspaceCatalog } from "../../lib/tcserver/workspaces";
import { workErrorWords } from "../../lib/workErrorWords";
import { matching, type LinkPlace } from "./model";

/**
 * Link a code workspace… and Link to a job… (docs/agents/workspace-links.md "Where he makes it"): the workspaces not
 * linked yet, as the rail lists them, a field to find one, and Link. A job takes all the checked repos in one press.
 */

/** A workspace the picker offers: a code workspace (its rail glyph) or a job (its sector's dot). */
export type LinkChoice = LinkPlace & { environmentId: string; kind: "code" | "work"; sector?: string | null };

export function LinkDialog({
  title,
  description,
  choices,
  empty,
  onLink,
  onClose,
}: {
  title: string;
  description: string;
  choices: readonly LinkChoice[];
  /** What the list says with nothing to offer. */
  empty: string;
  onLink: (choice: LinkChoice) => Promise<void>;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Modal busy={pending} onClose={onClose} title={title} description={description} size="sm">
      <Body pending={pending} setPending={setPending} choices={choices} empty={empty} onLink={onLink} onClose={onClose} />
    </Modal>
  );
}

function Body({ choices, empty, onLink, onClose, pending, setPending }: { pending: boolean; setPending(value: boolean): void; choices: readonly LinkChoice[]; empty: string; onLink: (choice: LinkChoice) => Promise<void>; onClose: () => void }) {
  const close = useModalClose();
  const [query, setQuery] = useState("");
  const [chosenKey, setChosenKey] = useState<string | null>(null);
  const [checked, check] = useState<string[]>([]);
  const multi = choices[0]?.kind === "code";
  const [error, setError] = useState<string | null>(null);
  const shown = useMemo(() => matching(choices, query), [choices, query]);
  const keyOf = (c: LinkChoice): string => `${c.environmentId}\0${c.workspaceId}`;
  // The pick stays while it is listed; otherwise the first row is the pick.
  const chosen = shown.find((c) => keyOf(c) === chosenKey) ?? shown[0] ?? null;
  const selected = multi ? choices.filter(c => checked.includes(keyOf(c))) : chosen ? [chosen] : [];
  const link = async (): Promise<void> => {
    if (!selected.length || pending) return;
    setPending(true);
    setError(null);
    for (const item of selected) {
      try {
        await onLink(item);
        check(prev => prev.filter(key => key !== keyOf(item)));
      } catch (error) {
        setError(refusedWords(error));
        setPending(false);
        return;
      }
    }
    if (close) close(onClose);
    else onClose();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    if (!shown.length) return;
    const at = chosen ? shown.indexOf(chosen) : -1;
    setChosenKey(keyOf(shown[Math.min(shown.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))]!));
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void link();
      }}
    >
      <ModalBody>
        <div className="flex min-w-0 flex-col gap-1">
          {choices.length ? (
            <InputGroup leading={<Search className="size-3.5" />}>
              <GroupInput
                value={query}
                placeholder="Find a workspace"
                aria-label="Workspace"
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={multi ? undefined : onKey}
              />
            </InputGroup>
          ) : null}
          <ChoiceList rows={shown} chosen={chosen} onChoose={(c) => setChosenKey(keyOf(c))} empty={choices.length ? "No workspace matches" : empty}
            ticks={multi ? {
              pending,
              checked: c => checked.includes(keyOf(c)),
              toggle: (c, on) => check(prev => on ? [...prev, keyOf(c)] : prev.filter(key => key !== keyOf(c))),
            } : undefined} />
          {multi && selected.length > 0 && <p role="status" className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Link {new Intl.ListFormat("en").format(selected.map(item => item.name))}</p>}
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel={selected.length > 1 ? `Link ${selected.length} repos` : "Link"} pending={pending} disabled={!selected.length} />
    </form>
  );
}

/** A refused link in the window's words: Work's own when it knows the fault, else the host's sentence without its prefix. */
export function refusedWords(err: unknown): string {
  const known = workErrorWords(err);
  if (known) return known;
  return err instanceof Error ? err.message.replace(/^refused: /, "") : "That did not go through. Try again.";
}

type Ticks = {
  pending: boolean;
  checked(c: LinkChoice): boolean;
  toggle(c: LinkChoice, on: boolean): void;
};

function ChoiceList({ rows, chosen, onChoose, empty, ticks }: { rows: LinkChoice[]; chosen: LinkChoice | null; onChoose: (c: LinkChoice) => void; empty: string; ticks?: Ticks }) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const pickRef = useRef<HTMLDivElement>(null);
  useEffect(() => pickRef.current?.scrollIntoView({ block: "nearest" }), [chosen]);
  const { workspaces } = useWorkspaceCatalog();
  const environments = useEnvironments();
  const keyOf = useMemo(() => aliasKeys(workspaces).workspaceId, [workspaces]);
  // A host's name only where two rows share a name: otherwise it says nothing new.
  const hostOf = (c: LinkChoice): string | null =>
    rows.some((o) => o !== c && o.name === c.name) ? (environments.find((e) => e.id === c.environmentId)?.name ?? c.host) : null;
  if (!rows.length) return <PickerNote>{empty}</PickerNote>;
  return (
    <div ref={lockOverscroll} role={ticks ? "group" : "listbox"} aria-label="Workspaces" className="max-h-[196px] overflow-x-hidden overflow-y-auto overscroll-none [--scrollbar-inset:var(--radius-lg)]">
      {rows.map((c) => {
        const picked = c === chosen;
        const host = hostOf(c);
        const key = keyOf(c.workspaceId);
        const look = workspaceLook(key);
        const label = (
          <>
            {c.kind === "work" ? (
              <SectorDot sector={c.sector ?? null} />
            ) : (
              <WorkspaceGlyph logoPath={look.logoPath} mascotName={look.mascotName} color={look.color} projectKey={key} workspaceId={c.workspaceId} className="size-3.5 shrink-0" mascotClassName="size-3 shrink-0" />
            )}
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            {host ? <span className="shrink-0 text-xs text-muted-foreground">{host}</span> : null}
          </>
        );
        if (ticks) {
          return (
            <label key={`${c.environmentId}:${c.workspaceId}`} data-workspace={c.workspaceId}
              className="flex min-h-8 items-center gap-2 rounded-md px-1 text-[13px] hover:bg-foreground/7 focus-within:bg-foreground/7 pointer-coarse:min-h-11">
              <Checkbox aria-label={host ? `${c.name} ${host}` : c.name} disabled={ticks.pending} checked={ticks.checked(c)} onCheckedChange={on => ticks.toggle(c, on)} />
              {label}
            </label>
          );
        }
        return (
          <div
            key={`${c.environmentId}:${c.workspaceId}`}
            ref={picked ? pickRef : undefined}
            role="option"
            aria-selected={picked}
            data-workspace={c.workspaceId}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChoose(c)}
            className={cn("flex w-full cursor-default items-center rounded-lg text-left", MENU_ROW, picked ? "bg-muted" : ROW_PRESS)}
          >
            {label}
          </div>
        );
      })}
    </div>
  );
}
