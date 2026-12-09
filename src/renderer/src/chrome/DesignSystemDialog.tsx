import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  DEFAULT_LOOK_SIZES,
  DEFAULT_LOOK_THEMES,
  DS_ADDON_MAX,
  DS_COMMAND_MAX,
  DS_DOCS_MAX,
  DS_LABEL_MAX,
  DS_NAME_MAX,
  DS_QUERY_MAX,
  DS_SIZES_MAX,
  DS_THEMES_MAX,
  readDesignSystem,
  type DesignSystem,
  type DesignSystemProblem,
  type LookTheme,
} from "@server/shared/designSystem";
import { Region } from "../components/bones";
import { ChoiceToggle } from "../components/choice-toggle";
import { BusyLabel, Button } from "../components/ui/button";
import { Dialog, DialogDescription } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { cn } from "../lib/cn";
import { dialogErrorWords } from "../lib/dialogErrorWords";
import { modOrCtrl } from "../lib/keys";
import { useComputerName } from "../lib/settings/computerName";
import { detectWorkspaceDesignSystem, setWorkspaceDesignSystem } from "../lib/tcserver/projects";
import type { WorkspaceMeta } from "../lib/tcserver/types";
import { confirmAction, DialogFooter, ErrorLine } from "./ConfirmDialog";
import { Field } from "./DialogField";
import { Plus, X } from "./icons";
import { ModalBody, ModalPanel, useClosingDialog } from "./Modal";

type SizeRow = { key: number; name: string; width: string; height: string };
type ThemeRow = { key: number; name: string; scheme: LookTheme["scheme"]; query: string };
/** What the form holds: the fields as typed, the numbers as text, one path a line. */
export type DesignDraft = { name: string; docs: string; addon: string; preview: string; sizes: SizeRow[]; themes: ThemeRow[] };

let nextKey = 0;
const key = (): number => ++nextKey;

/** A design system as the form's fields; none set starts as a desktop and a phone, in light and dark. */
export function draftOf(ds: DesignSystem | null | undefined): DesignDraft {
  return {
    name: ds?.name ?? "",
    docs: (ds?.docs ?? []).join("\n"),
    addon: ds?.addon ?? "",
    preview: ds?.preview ?? "",
    sizes: (ds?.sizes ?? DEFAULT_LOOK_SIZES).map((s) => ({ key: key(), name: s.name, width: String(s.width), height: String(s.height) })),
    themes: (ds?.themes ?? DEFAULT_LOOK_THEMES).map((t) => ({ key: key(), name: t.name, scheme: t.scheme, query: t.query ?? "" })),
  };
}

/** The size and theme rows that count: a row left wholly blank is dropped, not refused. */
const sizesIn = (draft: DesignDraft): SizeRow[] => draft.sizes.filter((s) => s.name.trim() || s.width.trim() || s.height.trim());
const themesIn = (draft: DesignDraft): ThemeRow[] => draft.themes.filter((t) => t.name.trim() || t.query.trim());

/** The draft in the row's shape for `readDesignSystem`. */
export function inputOf(draft: DesignDraft): unknown {
  return {
    name: draft.name,
    docs: draft.docs.split("\n"),
    addon: draft.addon,
    preview: draft.preview,
    sizes: sizesIn(draft).map((s) => ({ name: s.name, width: Number(s.width || NaN), height: Number(s.height || NaN) })),
    themes: themesIn(draft).map((t) => ({ name: t.name, scheme: t.scheme, query: t.query })),
  };
}

const sameDraft = (a: DesignDraft, b: DesignDraft): boolean => JSON.stringify(inputOf(a)) === JSON.stringify(inputOf(b));

/** A refusal in the form's terms: the part it stands under and, in a list, the row (by its key) and the field. */
export type Problem = { part: DesignSystemProblem["part"]; key?: number; field?: DesignSystemProblem["field"]; words: string };

/**
 * `readDesignSystem`'s row is its place among the rows it kept: blank rows dropped, a later row of a name already
 * listed dropped too. The draft's row at that place, by the same rules.
 */
function rowAt<T extends { key: number; name: string }>(rows: readonly T[], index: number): number | undefined {
  const seen = new Set<string>();
  const kept = rows.filter((row) => {
    const name = row.name.replace(/\s+/g, " ").trim().toLowerCase();
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  return kept[index]?.key;
}

/** The draft read for Save: the setting, or the problem with the draft row it names. */
export function readDraft(draft: DesignDraft): DesignSystem | Problem {
  const read = readDesignSystem(inputOf(draft));
  if (!("words" in read)) return read;
  const key = read.index === undefined ? undefined : read.part === "sizes" ? rowAt(sizesIn(draft), read.index) : read.part === "themes" ? rowAt(themesIn(draft), read.index) : undefined;
  return { part: read.part, words: read.words, ...(key === undefined ? {} : { key }), ...(read.field ? { field: read.field } : {}) };
}

/** The field a problem names, as the form marks it (`data-ds-field`), so Save can put the focus there. */
export function problemField(problem: Problem): string | null {
  if (problem.part === "sizes" || problem.part === "themes") {
    if (problem.key === undefined || !problem.field || problem.field === "scheme") return null;
    return `${problem.part}:${problem.key}:${problem.field}`;
  }
  return problem.part;
}

const SCHEMES = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

/** What the fill said last: nothing yet, nothing found, or why it could not read. */
type Fill = { state: "idle" } | { state: "reading"; auto: boolean } | { state: "none" } | { state: "failed"; why: string };

/**
 * A workspace's design system (src/shared/designSystem.ts): the component library its UI is built from, which every
 * prototype thread reads. Fill from the repo asks the workspace's computer what its repo names and puts the answer in
 * the fields; nothing is kept until Save. Opened with none set, it fills once by itself, the form drawn as bones while
 * it reads; a fill he asks for holds the fields read-only until it answers, and Cancel stays. Save checks the draft with
 * `readDesignSystem` (its words under the part they name, the field they name marked and focused) and sends it to the
 * workspace's own computer, which writes a linked workspace's on its settings home. Remove… asks first and clears it.
 * Cancel, Escape and the backdrop ask before a changed draft is dropped.
 */
/** What the dialog reads of a workspace: any page that holds one can open it in place. */
export type DesignSystemWorkspace = Pick<WorkspaceMeta, "id" | "environmentId" | "name" | "designSystem">;

/**
 * Mount it only while it is open, as `PreambleDialog`: it opens as it mounts, and every close (Save, Remove, Cancel,
 * Escape) plays the exit and then calls `onClose`, where the caller unmounts it.
 */
export function DesignSystemDialog({ workspace, onClose }: { workspace: DesignSystemWorkspace; onClose: () => void }) {
  const saved = workspace.designSystem ?? null;
  const computer = useComputerName(workspace.environmentId).name;
  const [initial] = useState(() => draftOf(saved));
  const [draft, setDraft] = useState(initial);
  const [fill, setFill] = useState<Fill>(() => (saved ? { state: "idle" } : { state: "reading", auto: true }));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const asking = useRef(false);
  const live = useRef(true);
  const form = useRef<HTMLFormElement>(null);
  const { root, closeThen } = useClosingDialog(onClose, pending);
  const dirty = !sameDraft(draft, initial);
  const reading = fill.state === "reading";

  // While the repo is read the fields hold still (read-only, so the focus stays where it is): the answer replaces
  // them, and words typed meanwhile would be lost under it.
  const edit = (change: Partial<DesignDraft>): void => {
    if (reading) return;
    setDraft((d) => ({ ...d, ...change }));
    setProblem(null);
  };

  const runFill = (auto: boolean): void => {
    setFill({ state: "reading", auto });
    setError(null);
    detectWorkspaceDesignSystem(workspace.id).then(
      (found) => {
        if (!live.current) return;
        if (found) {
          setDraft(draftOf(found));
          setProblem(null);
        }
        setFill(found ? { state: "idle" } : { state: "none" });
      },
      (err: unknown) => {
        if (live.current) setFill({ state: "failed", why: dialogErrorWords(err, computer) || "The repo could not be read." });
      },
    );
  };

  // Opened with none set: the fill runs once by itself, so he corrects rather than types.
  const started = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  // Every render, and it does its work on the first alone.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!saved) runFill(true);
  });

  const submit = async (e?: FormEvent): Promise<void> => {
    e?.preventDefault();
    if (!dirty || pending || reading) return;
    const clean = readDraft(draft);
    if ("words" in clean) {
      setProblem(clean);
      // The field it names takes the focus, where he fixes it; the words under it say what is wrong.
      const named = problemField(clean);
      const field = named ? form.current?.querySelector<HTMLElement>(`[data-ds-field="${named}"]`) : null;
      field?.focus();
      return;
    }
    setPending(true);
    setError(null);
    try {
      await setWorkspaceDesignSystem(workspace.id, clean);
      closeThen(onClose);
    } catch (err) {
      setError(dialogErrorWords(err, computer));
      setPending(false);
    }
  };

  const cancel = async (): Promise<void> => {
    if (pending || asking.current) return;
    if (dirty) {
      asking.current = true;
      const drop = await confirmAction({ title: "Discard your changes?", body: `What you changed in ${workspace.name}'s design system is not saved.`, action: "Discard", danger: true });
      asking.current = false;
      if (!drop) return;
    }
    closeThen(onClose);
  };

  const remove = async (): Promise<void> => {
    if (!saved || pending || asking.current) return;
    asking.current = true;
    const gone = await confirmAction({
      title: "Remove the design system?",
      body: `Prototype threads in ${workspace.name} stop reading ${saved.name}.`,
      action: "Remove",
      danger: true,
      run: () => setWorkspaceDesignSystem(workspace.id, null),
    });
    asking.current = false;
    if (gone) closeThen(onClose);
  };

  const fillLine =
    fill.state === "none" ? (
      <span data-fill-none>Nothing in the repo names one</span>
    ) : fill.state === "failed" ? (
      <span data-fill-failed className="text-destructive">
        {fill.why}
      </span>
    ) : undefined;

  return (
    <Dialog {...root} onOpenChange={(open) => (open ? root.onOpenChange(open) : void cancel())}>
      <ModalPanel title="Design system" size="md" busy={pending}>
        <form
          ref={form}
          onSubmit={(e) => void submit(e)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && modOrCtrl(e)) {
              e.preventDefault();
              void submit();
            }
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <ModalBody>
            {/* It names a workspace that may be long: the body's first line, read whole, never a cut subtitle. */}
            <DialogDescription>{`What prototype threads in ${workspace.name} build from`}</DialogDescription>
            <Region loading={reading && fill.auto} label="Reading the repo" bones={<Fields draft={SAMPLE} />}>
              <Fields
                draft={draft}
                edit={edit}
                problem={problem}
                reading={reading}
                hint={fillLine}
                fillButton={
                  <Button type="button" variant="ghost" size="xs" className="-me-2 -my-1" disabled={pending || reading} onClick={() => runFill(false)}>
                    <BusyLabel busy={reading} label="Fill from the repo" />
                  </Button>
                }
                autoFocus
              />
            </Region>
            <ErrorLine error={error} />
          </ModalBody>
          <DialogFooter
            onCancel={() => void cancel()}
            confirmLabel="Save"
            pending={pending}
            // A read is safe to leave: Cancel stays, only Save waits for it.
            disabled={!dirty || reading}
            start={
              saved ? (
                <Button type="button" variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" disabled={pending} onClick={() => void remove()}>
                  Remove…
                </Button>
              ) : undefined
            }
          />
        </form>
      </ModalPanel>
    </Dialog>
  );
}

/** The sample the bones are drawn from while the first fill reads: a filled form, in the shape it lands in. */
const SAMPLE: DesignDraft = {
  name: "Kobra on Base UI",
  docs: "docs/DESIGN.md\nsrc/renderer/src/components/README.md",
  addon: "kobra",
  preview: "bun run ui:preview",
  sizes: [
    { key: -1, name: "Desktop", width: "1280", height: "800" },
    { key: -2, name: "Phone", width: "390", height: "844" },
  ],
  themes: [
    { key: -3, name: "Light", scheme: "light", query: "" },
    { key: -4, name: "Dark", scheme: "dark", query: "" },
  ],
};

const STILL = (): void => {};

/** A list's heading: the 12px label at its start, Add at its end while there is room for one more. */
function ListHead({ label, id, add }: { label: string; id: string; add?: { label: string; onAdd: () => void } }) {
  return (
    // The 24px Add hangs 4px over and under the 16px label's line, so the rows sit 4px under the label as a field does.
    <div className="flex items-center justify-between gap-2">
      <h3 id={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </h3>
      {add ? (
        <Button type="button" variant="ghost" size="xs" className="-me-2 -my-1" onClick={add.onAdd}>
          <Plus aria-hidden />
          {add.label}
        </Button>
      ) : null}
    </div>
  );
}

/** A row's remove: a quiet ghost cross, red on hover. */
function RemoveRow({ label, onRemove, className }: { label: string; onRemove: () => void; className?: string }) {
  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={label} className={cn("text-muted-foreground hover:text-destructive", className)} onClick={onRemove}>
      <X aria-hidden />
    </Button>
  );
}

const digits = (text: string): string => text.replace(/\D+/g, "").slice(0, 4);

function Fields({
  draft,
  edit = STILL,
  problem = null,
  reading = false,
  hint,
  fillButton,
  autoFocus = false,
}: {
  draft: DesignDraft;
  edit?: (change: Partial<DesignDraft>) => void;
  problem?: Problem | null;
  reading?: boolean;
  hint?: ReactNode;
  fillButton?: ReactNode;
  autoFocus?: boolean;
}) {
  const said = (part: Problem["part"]): string | undefined => (problem?.part === part ? problem.words : undefined);
  // A row's field the problem names: marked invalid and described by the words under its list.
  const named = (part: "sizes" | "themes", key: number, field: NonNullable<Problem["field"]>) =>
    problem?.part === part && problem.key === key && problem.field === field ? { "aria-invalid": true, "aria-describedby": `ds-${part}-problem` } : {};
  const at = (part: "sizes" | "themes", key: number, field: NonNullable<Problem["field"]>) => ({ "data-ds-field": `${part}:${key}:${field}`, readOnly: reading, ...named(part, key, field) });
  const setSize = (key: number, change: Partial<SizeRow>) => edit({ sizes: draft.sizes.map((s) => (s.key === key ? { ...s, ...change } : s)) });
  const setTheme = (key: number, change: Partial<ThemeRow>) => edit({ themes: draft.themes.map((t) => (t.key === key ? { ...t, ...change } : t)) });
  return (
    <div className="@container/ds flex flex-col gap-4">
      {/* The label's line holds the 24px Fill button, hung over and under it: centred, since its held widths give it no baseline. */}
      <Field label="Library" aside={fillButton} hint={hint} error={said("name")} className="[&>div:first-child]:items-center">
        <Input data-ds-field="name" autoFocus={autoFocus} readOnly={reading} value={draft.name} maxLength={DS_NAME_MAX} spellCheck={false} autoComplete="off" onChange={(e) => edit({ name: e.target.value })} />
      </Field>
      <Field label="Docs" error={said("docs")}>
        <Textarea
          data-ds-field="docs"
          readOnly={reading}
          value={draft.docs}
          rows={2}
          wrap="off"
          placeholder="docs/DESIGN.md"
          spellCheck={false}
          className="max-h-36 resize-none font-mono text-xs leading-5"
          onChange={(e) => edit({ docs: e.target.value.split("\n").slice(0, DS_DOCS_MAX).join("\n") })}
        />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Field label="Add-on" error={said("addon")}>
          <Input data-ds-field="addon" readOnly={reading} value={draft.addon} maxLength={DS_ADDON_MAX} spellCheck={false} autoComplete="off" onChange={(e) => edit({ addon: e.target.value })} />
        </Field>
        <Field label="Preview command" error={said("preview")}>
          <Input data-ds-field="preview" readOnly={reading} value={draft.preview} maxLength={DS_COMMAND_MAX} spellCheck={false} autoComplete="off" className="font-mono text-xs" onChange={(e) => edit({ preview: e.target.value })} />
        </Field>
      </div>
      <section aria-labelledby="ds-sizes" className="flex flex-col gap-1">
        <ListHead
          id="ds-sizes"
          label="Sizes"
          add={draft.sizes.length < DS_SIZES_MAX ? { label: "Add size", onAdd: () => edit({ sizes: [...draft.sizes, { key: key(), name: "", width: "", height: "" }] }) } : undefined}
        />
        <div className="flex flex-col gap-2">
          {draft.sizes.map((s, i) => {
            const n = s.name.trim() || `size ${i + 1}`;
            return (
              <div key={s.key} data-size-row className="grid grid-cols-[minmax(0,1fr)_4rem_auto_4rem_auto] items-center gap-2">
                <Input {...at("sizes", s.key, "name")} aria-label={`Size ${i + 1} name`} value={s.name} maxLength={DS_LABEL_MAX} placeholder="Tablet" onChange={(e) => setSize(s.key, { name: e.target.value })} />
                <Input {...at("sizes", s.key, "width")} aria-label={`${n} width`} inputMode="numeric" value={s.width} placeholder="768" className="text-right tabular-nums" onChange={(e) => setSize(s.key, { width: digits(e.target.value) })} />
                <span aria-hidden className="text-xs text-muted-foreground">
                  ×
                </span>
                <Input {...at("sizes", s.key, "height")} aria-label={`${n} height`} inputMode="numeric" value={s.height} placeholder="1024" className="text-right tabular-nums" onChange={(e) => setSize(s.key, { height: digits(e.target.value) })} />
                <RemoveRow label={`Remove ${n}`} onRemove={() => edit({ sizes: draft.sizes.filter((x) => x.key !== s.key) })} />
              </div>
            );
          })}
        </div>
        {said("sizes") ? (
          <p id="ds-sizes-problem" className="text-xs text-destructive">
            {said("sizes")}
          </p>
        ) : null}
      </section>
      <section aria-labelledby="ds-themes" className="flex flex-col gap-1">
        <ListHead
          id="ds-themes"
          label="Themes"
          add={draft.themes.length < DS_THEMES_MAX ? { label: "Add theme", onAdd: () => edit({ themes: [...draft.themes, { key: key(), name: "", scheme: "light", query: "" }] }) } : undefined}
        />
        {/* Narrow, a theme is two lines: 12px between themes keeps each pair together. */}
        <div className="flex flex-col gap-3 @[30rem]/ds:gap-2">
          {draft.themes.map((t, i) => {
            const n = t.name.trim() || `theme ${i + 1}`;
            return (
              // Narrow, the query takes a line of its own under the name; the tab order stays name, scheme, query, remove.
              <div
                key={t.key}
                data-theme-row
                className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 [grid-template-areas:'name_scheme_remove''query_query_query'] @[30rem]/ds:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] @[30rem]/ds:[grid-template-areas:'name_scheme_query_remove']"
              >
                <Input {...at("themes", t.key, "name")} className="[grid-area:name]" aria-label={`Theme ${i + 1} name`} value={t.name} maxLength={DS_LABEL_MAX} placeholder="Dim" onChange={(e) => setTheme(t.key, { name: e.target.value })} />
                <ChoiceToggle label={`${n} scheme`} value={t.scheme} options={SCHEMES} onChange={(scheme) => setTheme(t.key, { scheme })} className="[grid-area:scheme]" />
                <Input {...at("themes", t.key, "query")} aria-label={`${n} address query`} value={t.query} maxLength={DS_QUERY_MAX} placeholder="Query" spellCheck={false} autoComplete="off" className="font-mono text-xs [grid-area:query]" onChange={(e) => setTheme(t.key, { query: e.target.value })} />
                <RemoveRow className="[grid-area:remove]" label={`Remove ${n}`} onRemove={() => edit({ themes: draft.themes.filter((x) => x.key !== t.key) })} />
              </div>
            );
          })}
        </div>
        {said("themes") ? (
          <p id="ds-themes-problem" className="text-xs text-destructive">
            {said("themes")}
          </p>
        ) : null}
      </section>
    </div>
  );
}
