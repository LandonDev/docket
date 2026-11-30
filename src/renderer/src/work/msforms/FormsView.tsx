import { HostLinkLine, useHostLinkDown } from "../shell/hostLinkDown";
import { useLinkMay } from "../../lib/linkMay";
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import type { FolderRef } from "@shared/work/files";
import type { FormListRow, MsFormView } from "@shared/contract-work-msforms";
import { Plus } from "../../chrome/icons";
import { RowsContextMenu, RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { confirmAction } from "../../chrome/ConfirmDialog";
import { ItemButton } from "../../components/ui/item";
import { BusyLabel, Button } from "../../components/ui/button";
import { Region } from "../../components/bones";
import { Spinner } from "../../components/ui/spinner";
import { cn } from "../../lib/cn";
import { registry } from "../../lib/connection";
import { dayTime } from "../../lib/duration";
import { shell } from "../../stores/shell";
import { EmptyState } from "../../surfaces/SurfaceSkeleton";
import { sayError } from "../canvas/frame";
import { openInFiles } from "../files/openFrom";
import { openChatPicker } from "../../lib/besidePort";
import { selectTab, tabsNow } from "../files/store";
import { openWorkView, workOpenPort } from "../../lib/workSwitch";
import type { WorkViewProps } from "../views/registry";
import { loadFailure } from "../routines/plays/data";
import { ViewStateLine } from "../views/ViewStateLine";
import { Tip, TruncateTip, useTruncated } from "../../components/tip";
import { mergeForms, rowLine } from "./model";
import { FORM_KIND_WORDS } from "./newForm";
import { useFormMaking, useLibraryPlaces } from "./useFormMaking";

/**
 * A Work workspace's Forms (docs/agents/work-msforms.md "Forms view"): one list of the job's forms, ours and
 * Microsoft's, newest first. A row opens its form: a Microsoft form in a Files tab of its own, ours where it lives
 * (its Files tab, or the thread that made it). New in the header makes either kind; a Microsoft form is made in a
 * Teams or OneDrive place he picks there.
 */

/** `missed`: one source failed, the other's rows kept; its title and the cause, in his words. */
type Load = { status: "loading" } | { status: "error"; error: string } | { status: "ready"; rows: FormListRow[]; ms: MsFormView[]; missed: { word: string; detail: string } | null };

/** An older host may lack a source. A refusal from a source it has still counts as a failed read. */
function formSource<T>(request: Promise<T>): Promise<T | null> {
  return request.catch((error: unknown) => {
    if (error instanceof Error && /^(?:unknown method|no such method|unsupported method)\b/i.test(error.message)) return null;
    throw error;
  });
}

const listeners = new Set<() => void>();
/** Something changed the list (a make): every mounted list reads again. */
const changed = (): void => listeners.forEach((l) => l());

function useForms(env: string, workspaceId: string): [Load, () => void, () => Promise<void>] {
  const canReadOurs = useLinkMay(env, "work.forms.list", { workspaceId });
  const canReadMs = useLinkMay(env, "work.msforms.list", { workspaceId });
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [tick, setTick] = useState(0);
  const again = useCallback(() => setTick((t) => t + 1), []);
  // The read the effect holds, for Retry: the failure stays until it answers.
  const read = useRef<() => Promise<void>>(() => Promise.resolve());
  useEffect(() => {
    listeners.add(again);
    return () => void listeners.delete(again);
  }, [again]);
  useEffect(() => {
    let on = true;
    const link = registry.linkOf(env);
    let latest: symbol;
    const fetch = async (): Promise<void> => {
      const mine = Symbol();
      latest = mine;
      const ours = canReadOurs ? formSource(link.request<FormListRow[]>("work.forms.list", { workspaceId })) : Promise.resolve(null);
      const theirs = canReadMs ? formSource(link.request<{ forms: MsFormView[] }>("work.msforms.list", { workspaceId })).then((r) => r?.forms ?? null) : Promise.resolve(null);
      const [o, m] = await Promise.allSettled([ours, theirs]);
      if (!on || mine !== latest) return;
      const haveAnswer = (o.status === "fulfilled" && o.value !== null) || (m.status === "fulfilled" && m.value !== null);
      const failed = o.status === "rejected" ? o.reason : m.status === "rejected" ? m.reason : null;
      if (!haveAnswer && failed !== null) return setLoad({ status: "error", error: loadFailure(env, failed, "forms") });
      const ms = (m.status === "fulfilled" ? m.value : null) ?? [];
      const missed = failed === null ? null : { word: o.status === "rejected" ? "Docket forms did not load" : "Microsoft Forms did not load", detail: loadFailure(env, failed, "forms") };
      setLoad({ status: "ready", rows: mergeForms((o.status === "fulfilled" ? o.value : null) ?? [], ms), ms, missed });
    };
    read.current = fetch;
    void fetch();
    // A form's own change (a count, a state) moves its row.
    const off = link.onPush((push) => {
      if (push.push === "work.msforms" && push.workspaceId === workspaceId) again();
    });
    const offOpen = link.onOpen(() => void fetch());
    return () => {
      offOpen();
      on = false;
      off();
    };
  }, [env, workspaceId, tick, again, canReadOurs, canReadMs]);
  return [load, again, useCallback(() => read.current(), [])];
}

export function Head({ env, workspace }: WorkViewProps) {
  const linkDown = useHostLinkDown(env);
  const { offered, making, stage, make } = useFormMaking(workspace);
  const places = useLibraryPlaces(env, workspace.id, offered) ?? [];
  const ms: MenuRow[] = offered && places.length ? [{ kind: "sub", id: "ms", label: FORM_KIND_WORDS.microsoft.label, items: places.map((p): MenuRow => ({ kind: "item", id: `in:${p.id}`, label: p.group && p.group !== p.name ? `${p.group}, ${p.name}` : p.name })) }] : [];
  const rows: MenuRow[] = [...ms, { kind: "item", id: "ours", label: FORM_KIND_WORDS.tempcode.label, description: ms.length ? FORM_KIND_WORDS.tempcode.line : undefined }];
  const pick = (id: string): void => {
    if (linkDown) return;
    if (id === "ours") return void make("tempcode", null).then(() => openWorkView({ workspaceId: workspace.id, view: "files" }));
    const place = places.find((p) => id === `in:${p.id}`);
    if (place) void make("microsoft", place.root as FolderRef).then(() => (changed(), openWorkView({ workspaceId: workspace.id, view: "files" })));
  };
  return (
    <RowsMenu
      label="New"
      align="end"
      rows={rows}
      onPick={pick}
      trigger={<NewFormPress making={making} stage={stage} disabled={!!linkDown} />}
    />
  );
}

/** New form, the header's press. A Microsoft form takes 20 to 45 s: the press says each stage as the host starts it, as Files' state line does. */
export function NewFormPress({ making, stage, disabled = false, ...props }: { making: boolean; stage: string | null; disabled?: boolean } & ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost" size="sm" {...props} disabled={making || disabled}>
      {/* At rest the glyph and words as every view's New: `BusyLabel` keeps the spinner's room only while it spins. */}
      {making ? (
        <BusyLabel busy label="New form" busyLabel={stage ?? undefined} />
      ) : (
        <>
          <Plus />
          New form
        </>
      )}
    </Button>
  );
}

export function View({ env, workspace }: WorkViewProps) {
  const [load, retry, readAgain] = useForms(env, workspace.id);
  const linkDown = useHostLinkDown(env);
  if (linkDown) return <HostLinkLine word={linkDown} retryHost={env} />;
  return (
    <Region loading={load.status === "loading"} label="Loading forms" className="h-full" bones={FormsBones}>
      {load.status === "loading" ? null : <Forms env={env} workspace={workspace} load={load} retry={retry} readAgain={readAgain} />}
    </Region>
  );
}

/** The list once read: its failure, its empty line, or its rows. */
function Forms({ env, workspace, load, retry, readAgain }: Pick<WorkViewProps, "env" | "workspace"> & { load: Exclude<Load, { status: "loading" }>; retry(): void; readAgain(): Promise<void> }) {
  // His Retry spins in place, the failure kept, until the read answers.
  const [retrying, setRetrying] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  if (load.status === "error")
    return (
      <EmptyState
        title="Forms did not load"
        line={load.error}
        action={{
          label: "Retry",
          busy: retrying,
          onClick: () => {
            setRetrying(true);
            void readAgain().finally(() => setRetrying(false));
          },
        }}
      />
    );
  if (!load.rows.length && !load.missed) return <EmptyState title="No forms yet" />;

  const open = (row: FormListRow): void => {
    if (row.kind === "ms") {
      const form = load.ms.find((f) => f.formId === row.id);
      if (!form) return;
      setOpening(row.id);
      void openInFiles(workspace, { ref: { at: "msform", host: env, workspaceId: workspace.id, formId: form.formId, tenant: form.tenant }, name: form.title })
        // A form gone since the list was read: it falls back to the list, read again.
        .catch((err: unknown) => (sayError(err, "Couldn't open the form"), retry()))
        .finally(() => setOpening(null));
      return;
    }
    // Ours lives in its Files tab, or in the thread that made it.
    const tab = tabsNow(env, workspace.id).find((t) => t.itemId === row.id);
    if (tab) {
      selectTab(env, workspace.id, tab.id);
      return openWorkView({ workspaceId: workspace.id, view: "files" });
    }
    if (row.sessionId) {
      shell.closeViews();
      workOpenPort.get()?.(row.sessionId);
    }
  };

  // A Microsoft form's row can leave the list on his press: Forms keeps the form as it is.
  const forget = async (id: string): Promise<void> => {
    const form = load.ms.find((f) => f.formId === id);
    if (!form) return;
    if (!(await confirmAction({ title: `Remove “${form.title}” from the list?`, body: "It stays in Microsoft Forms.", action: "Remove" }))) return;
    await registry
      .linkOf(env)
      .request("work.msforms.forget", { workspaceId: workspace.id, formId: id })
      .then(retry, (err: unknown) => sayError(err, "Couldn't remove the form from the list"));
  };

  return (
    <div className="h-full min-h-0 overflow-x-hidden overflow-y-auto">
      {/* One source failed: the view's state line with its cause and Retry, over the other's rows. */}
      {load.missed ? (
        // The shared line cuts its cause to one line; while it is cut, the whole of it is the line's tip (as Templates').
        <TruncateTip text={load.missed.detail}>
          <div data-state-tip="">
            <ViewStateLine word={load.missed.word} detail={load.missed.detail} onRetry={readAgain} />
          </div>
        </TruncateTip>
      ) : null}
      <RowsContextMenu
        label="Form actions"
        lazyMount
        rowsFor={(id) => (id && load.ms.some((f) => f.formId === id) ? [{ kind: "item", id: "beside", label: "Open beside a chat…" }, { kind: "sep" }, { kind: "item", id: "forget", label: "Remove from List" }] : null)}
        onPick={(pick, id) => {
          if (pick === "forget" && id) return void forget(id);
          const form = pick === "beside" && id ? load.ms.find((f) => f.formId === id) : undefined;
          // Into one of the job's chats as the form's own item (work/beside), the one this list opens in Files.
          if (form) openChatPicker({ workspaceId: workspace.id, ref: { at: "msform", host: env, workspaceId: workspace.id, formId: form.formId, tenant: form.tenant }, name: form.title });
        }}
      >
        <FormRows rows={load.rows} opening={opening} onPress={open} />
      </RowsContextMenu>
    </div>
  );
}

/**
 * A form: its title over its line. Only the row that is opening keeps room at its end for "Opening…", so a row at rest
 * gives its line the whole width; what a narrow row still cuts reads whole in the row's tip.
 */
function Row({ row, busy, onPress }: { row: FormListRow; busy: boolean; onPress(): void }) {
  const line = rowLine(row, dayTime);
  const { ref, cut } = useTruncated(`${row.title}\n${line}`);
  return (
    <li data-forms-row {...(row.kind === "ms" ? { "data-menu-id": row.id } : {})} className="relative flex flex-col">
      <Tip label={`${row.title}, ${line}`} disabled={!cut}>
        <ItemButton ref={ref} onClick={onPress} className={cn("flex-col flex-nowrap items-stretch gap-0.5 px-2 py-1.5", busy && "pr-20")}>
          <span className="truncate text-[13px] font-medium text-foreground">{row.title}</span>
          <span className="truncate text-xs text-muted-foreground tabular-nums">{line}</span>
        </ItemButton>
      </Tip>
      {busy ? (
        <span className="absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-1.5 text-xs text-muted-foreground">
          <Spinner aria-hidden className="size-3" />
          Opening…
        </span>
      ) : null}
    </li>
  );
}

/** The forms, one row each. What else it is handed (the row menu's handlers) goes on the list. */
function FormRows({ rows, opening, onPress, ...list }: Omit<ComponentProps<"ul">, "children"> & { rows: readonly FormListRow[]; opening: string | null; onPress(row: FormListRow): void }) {
  return (
    <ul aria-label="Forms" {...list} className="mx-auto flex max-w-[672px] flex-col gap-px px-4 py-4">
      {rows.map((row) => (
        <Row key={`${row.kind}:${row.id}`} row={row} busy={opening === row.id} onPress={() => onPress(row)} />
      ))}
    </ul>
  );
}

/** Three forms at rest, of both kinds, one with no answer yet: the list's bones. */
const SAMPLE_FORMS: readonly FormListRow[] = [
  { kind: "ms", id: "sample:ms-1", title: "Spring intramurals sign-up", state: "open", count: 42, lastAnswerAt: null, updatedAt: 0 },
  { kind: "ours", id: "sample:ours-1", title: "Equipment checkout", state: "open", count: null, lastAnswerAt: null, updatedAt: 0 },
  { kind: "ms", id: "sample:ms-2", title: "Staff availability, week of the tournament", state: "draft", count: 0, lastAnswerAt: null, updatedAt: 0 },
];

function FormsBones() {
  return <FormRows rows={SAMPLE_FORMS} opening={null} onPress={() => undefined} />;
}
