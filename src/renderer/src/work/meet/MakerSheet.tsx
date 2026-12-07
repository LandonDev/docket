import { useEffect, useRef, useState, type ReactNode } from "react";
import type { SectorKey } from "@shared/work";
import { dateIn, newPublicId, type PollDoc, type PollInput } from "@shared/work/meet";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { openUrl } from "../../lib/native";
import { Field, FieldRow } from "../../chrome/DialogField";
import { useClosingDialog } from "../../chrome/Modal";
import { Eye, Trash2 } from "../../chrome/icons";
import { Bones } from "../../components/bones";
import { ChoiceSelect } from "../../components/choice-select";
import { ChoiceToggle } from "../../components/choice-toggle";
import { BusyLabel, Button } from "../../components/ui/button";
import { Tip } from "../../components/tip";
import { DateField } from "../../components/ui/date-field";
import { Input } from "../../components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "../../components/ui/sheet";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { TimeField } from "../../components/ui/time-field";
import { loadToast } from "../../components/ui/toaster";
import { EmptyState } from "../../surfaces/SurfaceSkeleton";
import { jobNameNow } from "../jobName";
import { DownLine } from "../shell/DownLine";
import { downOf } from "../shell/lifeosDown";
import type { LifeosSession } from "../shell/lifeos";
import { keepPlace, keptPlace } from "../shell/place";
import { Asked } from "./Asked";
import { meetErrorWords, meetWrites, PREVIEW_ON, previewAddress, useCalendars, usePeople, usePoll, type Calendar } from "./data";
import { MonthPicker, WeekdayPicker } from "./DayPicker";
import { GateBuilder } from "./GateBuilder";
import { MailsDialog } from "./MailsDialog";
import {
  checkForm,
  confirmOf,
  fitWhere,
  formOf,
  KEEP_DAYS,
  keptOf,
  LENGTHS,
  lengthWords,
  MAKER_KEPT_SHAPE,
  makerDefaults,
  pollInputOf,
  shapeLines,
  SLOTS,
  withoutPast,
  targetKey,
  type MakerErrors,
  type MakerForm,
  type MakerKept,
  type Where,
} from "./model";
import { openMaker, openShare } from "./place";
import { removePoll } from "./verbs";

/**
 * The maker (docs/agents/work-meet.md "The maker"; prototype maker.html, "A sheet"): one 480px column in the order
 * he thinks: what, which days and hours, the meeting, who is asked, what they fill in first, how it ends. Every
 * group arrives filled from the defaults and his last choices for the job. Save draft keeps it in LifeOS; Publish
 * opens it at its address (his press calls `meet:publish` straight, no Outbox row) and hands over to Share. An
 * open poll's days, hours and slot are fixed, since every answer is painted over them: they read as words with
 * Duplicate to change; its title, note, people asked, close date and the names switch stay his to change.
 */

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const MODES = [
  { value: "times", label: "Dates" },
  // Short enough that three share a narrow sheet's row: dates with times, a weekly time, whole days.
  { value: "weekly", label: "Weekly" },
  { value: "days", label: "Whole days" },
] as const;
const KEEP = KEEP_DAYS.map((d) => ({ value: String(d), label: `${d} days after it closes` }));
const LENGTH_CHOICES = LENGTHS.map((m) => ({ value: String(m), label: lengthWords(m) }));
const KEPT_KEY = "meet-maker";

type Press = "draft" | "publish" | "save" | "preview" | "duplicate";

export interface MakerSheetProps {
  env: string;
  workspaceId: string;
  sector: SectorKey;
  lifeos: LifeosSession;
  /** the poll to change, or null for a new one */
  poll: string | null;
  onClose: () => void;
}

/** Three fields to a row while the sheet has room; two in a narrow window, so no value is cut. */
export const THREE_ACROSS = "grid grid-cols-2 gap-3 @min-[26rem]/maker:grid-cols-3";
/** Two fields to a row while the sheet has room; one to a row in a narrow window, so a date or a phrase is whole. */
export const TWO_ACROSS = "grid grid-cols-1 gap-3 @min-[26rem]/maker:grid-cols-2";
/** Under 26rem the footer drops Cancel: the sheet's own close in its header does the same, and Publish keeps its line. */
export const NARROW_FOOTER = "@max-[26rem]/maker:[&_[data-dialog-cancel]]:hidden";

/**
 * Preview at the footer's start: its word while the sheet has room, its eye alone (named, its tip the word) in a
 * narrow window, so the footer's three verbs keep one line; beside Delete… (`compact`) its eye alone at every width,
 * for the same line. While it works its word and spinner show at any width.
 */
export function PreviewPress({ busy, disabled, compact, onClick }: { busy: boolean; disabled: boolean; compact?: boolean; onClick: () => void }) {
  return (
    <Tip label="Preview">
      <Button variant="ghost" aria-label="Preview" disabled={disabled} onClick={onClick} className={busy ? undefined : compact ? "px-2" : "px-2 @min-[26rem]/maker:px-3"}>
        <Eye />
        <span className={busy ? "inline-flex" : compact ? "hidden" : "hidden @min-[26rem]/maker:inline-flex"}>
          <BusyLabel busy={busy} label="Preview" align="start" />
        </span>
      </Button>
    </Tip>
  );
}

/**
 * Delete… at the footer's start, for a draft already saved: plain destructive words while the sheet has room, its bin
 * alone (named, its tip the words) in a narrow window, as Preview gives up its word.
 */
export function DeletePress({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <Tip label="Delete…">
      <Button variant="ghost" aria-label="Delete…" disabled={disabled} onClick={onClick} className="px-2 text-destructive hover:text-destructive @min-[26rem]/maker:px-3">
        <Trash2 className="@min-[26rem]/maker:hidden" />
        <span className="hidden @min-[26rem]/maker:inline">Delete…</span>
      </Button>
    </Tip>
  );
}

export function MakerSheet(props: MakerSheetProps) {
  const [pending, setPending] = useState<Press | null>(null);
  const { root, closeThen } = useClosingDialog(props.onClose, pending !== null);
  return (
    <Sheet {...root}>
      <SheetContent side="right" width={480} showCloseButton={pending === null} aria-busy={pending ? true : undefined} className="@container/maker" data-meet-maker>
        {props.poll ? <Existing {...props} id={props.poll} pending={pending} setPending={setPending} closeThen={closeThen} /> : <Ready {...props} doc={null} pending={pending} setPending={setPending} closeThen={closeThen} />}
      </SheetContent>
    </Sheet>
  );
}

type Inner = MakerSheetProps & { pending: Press | null; setPending: (p: Press | null) => void; closeThen: (then: () => void) => void };

function Existing({ id, ...props }: Inner & { id: string }) {
  const read = usePoll(props.lifeos, id);
  if (read.status === "ready" && read.value) return <Ready {...props} doc={read.value} />;
  if (read.status === "loading") return <MakerBones title="Edit poll" />;
  return (
    <>
      <SheetHeader>
        <SheetTitle>Poll</SheetTitle>
      </SheetHeader>
      <EmptyState title={read.status === "failed" ? "The poll did not load" : "This poll is gone"} line={read.status === "failed" ? meetErrorWords(read.error, "LifeOS did not answer") : undefined} />
    </>
  );
}

/** The sheet's shape while what it shows is read: its title, then the first groups in their own words. */
export function MakerBones({ title }: { title: string }) {
  return (
    <>
      <SheetHeader>
        <SheetTitle>{title}</SheetTitle>
      </SheetHeader>
      <Bones label="Loading the poll" className="px-5">
        <div className="flex flex-col gap-4">
          <Field label="Title">
            <Input readOnly value="Spring planning call" />
          </Field>
          <Field label="Note">
            <Textarea readOnly rows={2} value="Half an hour to settle the venue." />
          </Field>
        </div>
      </Bones>
    </>
  );
}

/** Waits for the job's calendars, which the form's defaults name, then the form. */
function Ready(props: Inner & { doc: PollDoc | null }) {
  const calendars = useCalendars(props.lifeos, props.sector);
  if (calendars === null) return <MakerBones title={props.doc ? "Edit poll" : "New poll"} />;
  return <Form {...props} calendars={calendars} />;
}

const today = (): string => dateIn(Date.now(), ZONE);

/** A group: its name in the 13px medium heading, then its fields 16px apart. */
export function Group({ title, children, id }: { title?: string; children: ReactNode; id?: string }) {
  return (
    <section data-maker-group={id} aria-label={title} className="flex flex-col gap-3">
      {title ? <h3 className="text-[13px] leading-5 font-medium text-foreground">{title}</h3> : null}
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

/** An open poll's fixed part: what it is, in words, one line each. */
export function Fixed({ lines, children }: { lines: string[]; children?: ReactNode }) {
  return (
    <div data-maker-fixed className="flex flex-col gap-0.5">
      {lines.map((line, i) => (
        <p key={line} className={i === 0 ? "text-[13px] leading-5 text-foreground" : "text-xs text-muted-foreground"}>
          {line}
        </p>
      ))}
      {children}
    </div>
  );
}

/** What a press of the footer did: the poll as saved, then the address it opened at or its preview, or LifeOS's refusal in his words. */
type Outcome = { saved?: { id: string; rev: number }; path?: string; preview?: string; failed?: string };

/** Saves the poll, then opens it (Publish) or asks the host for its preview. A step LifeOS refuses ends it with its words. */
async function submit(press: Press, a: { lifeos: LifeosSession; env: string; workspaceId: string; sector: SectorKey; id: string | null; input: PollInput }): Promise<Outcome> {
  const writes = meetWrites(a.lifeos);
  let saved: { id: string; rev: number };
  try {
    saved = await writes.savePoll({ ...(a.id ? { id: a.id } : {}), sector: a.sector, poll: a.input });
  } catch (err) {
    return { failed: meetErrorWords(err, "LifeOS did not save the poll") };
  }
  try {
    if (press === "publish") return { saved, path: (await writes.publish({ kind: "poll", id: saved.id, rev: saved.rev, publicId: newPublicId() })).path };
    if (press === "preview") return { saved, preview: await previewAddress(a.env, a.workspaceId, "poll", saved.id) };
  } catch (err) {
    return { saved, failed: meetErrorWords(err, press === "publish" ? "LifeOS did not open the poll" : "The preview did not open") };
  }
  return { saved };
}

function whereWords(form: MakerForm): string {
  if (form.where === "meet") return "Google Meet";
  if (form.where === "teams") return "Teams meeting";
  if (form.where === "place") return form.placeText || "In person";
  if (form.where === "phone") return form.calls === "me" ? "Phone call, you call them" : "Phone call, they call you";
  return "Place to follow";
}

function Form({ env, workspaceId, sector, lifeos, doc, calendars, pending, setPending, closeThen, onClose }: Inner & { doc: PollDoc | null; calendars: Calendar[] }) {
  const day = today();
  const [form, setForm] = useState<MakerForm>(() => {
    if (!doc) return makerDefaults(day, keptPlace<MakerKept>(workspaceId, KEPT_KEY, MAKER_KEPT_SHAPE), calendars);
    // An open poll's days are fixed as they are; a draft's past days fall away, and one with no calendar takes the main one.
    if (doc.state !== "draft") return formOf(doc);
    const made = withoutPast(formOf(doc), day);
    return made.calendar ? made : { ...made, calendar: targetKey((calendars.find((c) => c.main) ?? calendars[0])?.target) };
  });
  const [id, setId] = useState<string | null>(doc?._id ?? null);
  const [checked, setChecked] = useState<"draft" | "publish" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState(0);
  const [mailsOpen, setMailsOpen] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const people = usePeople(lifeos, sector);
  const patch = (p: Partial<MakerForm>): void => setForm((f) => ({ ...f, ...p }));
  const open = !!doc && doc.state !== "draft";
  const errors: MakerErrors = checked ? checkForm(form, day, checked === "publish") : {};
  const down = downOf(lifeos);
  // The poll's own calendar stays offered even when the job no longer lists it.
  const kept: Calendar | null = doc?.target && !calendars.some((c) => targetKey(c.target) === targetKey(doc.target)) ? { id: "kept", label: doc.target.account, target: doc.target, video: doc.place.kind === "video" ? [doc.place.video] : [] } : null;
  const choices = kept ? [...calendars, kept] : calendars;
  const chosen = choices.find((c) => targetKey(c.target) === form.calendar);
  const video = chosen?.video ?? [];
  const where: { value: Where; label: string }[] = [
    ...(video.includes("meet") ? [{ value: "meet" as const, label: "Google Meet" }] : []),
    ...(video.includes("teams") ? [{ value: "teams" as const, label: "Teams meeting" }] : []),
    { value: "place", label: "In person" },
    { value: "phone", label: "Phone call" },
    { value: "later", label: "I will say later" },
  ];

  // A press that finds something wrong takes the keys to the first field that says so.
  useEffect(() => {
    if (!asked) return;
    const first = body.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    first?.scrollIntoView?.({ block: "center" });
    // A group of days is reached through its one tab stop.
    const keys = first?.getAttribute("role") === "group" ? (first.querySelector<HTMLElement>('[tabindex="0"]') ?? first) : first;
    keys?.focus({ preventScroll: true });
  }, [asked]);

  const run = async (press: Press): Promise<void> => {
    const strict = press === "publish" || press === "save" || press === "preview";
    setChecked(press === "draft" ? "draft" : "publish");
    if (Object.keys(checkForm(form, day, strict)).length) return void setAsked((n) => n + 1);
    setPending(press);
    setError(null);
    const outcome = await submit(press, { lifeos, env, workspaceId, sector, id, input: pollInputOf(form, doc?.zone ?? ZONE, choices) });
    if (outcome.saved) {
      setId(outcome.saved.id);
      if (!open) keepPlace(workspaceId, KEPT_KEY, keptOf(form, day) as Record<string, unknown>);
    }
    if (outcome.failed !== undefined || !outcome.saved) {
      setPending(null);
      return void setError(outcome.failed ?? null);
    }
    const saved = outcome.saved;
    if (press === "publish") return closeThen(() => openShare(workspaceId, { poll: saved.id, ...(outcome.path ? { path: outcome.path } : {}) }));
    if (press === "preview") {
      if (outcome.preview) void openUrl(outcome.preview);
      return setPending(null);
    }
    if (press === "draft") {
      const title = form.title.trim();
      void loadToast().then((toast) => toast.success(`Saved ${title} as a draft`));
    }
    closeThen(onClose);
  };

  const duplicate = (): void => {
    if (!doc) return;
    setPending("duplicate");
    setError(null);
    meetWrites(lifeos)
      .duplicate(doc._id)
      .then(
        (made) => closeThen(() => openMaker(workspaceId, made.id)),
        (err: unknown) => {
          setPending(null);
          setError(meetErrorWords(err, "LifeOS did not copy the poll"));
        },
      );
  };

  // A draft already saved can go from here: asked first, then the sheet closes on the list without it.
  const remove = (): void => {
    if (!id) return;
    void removePoll(lifeos, { _id: id, title: form.title, state: "draft" }, () => closeThen(onClose));
  };

  const shape = shapeLines(form);
  const confirm = confirmOf(form);
  const held = !lifeos.client;

  return (
    // In a narrow window the header's close stands for Cancel, so the footer's three verbs keep one line.
    <div className={`flex min-h-0 flex-1 flex-col ${NARROW_FOOTER}`}>
      <SheetHeader>
        <SheetTitle>{doc ? "Edit poll" : "New poll"}</SheetTitle>
      </SheetHeader>
      <div ref={body} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <fieldset disabled={pending !== null} data-maker-fields className="m-0 min-w-0 border-0 p-0">
          <div className="flex flex-col gap-7 px-5 pb-6">
            {down ? <DownLine session={lifeos} /> : null}
            <Group id="what">
              <Field label="Title" error={errors.title}>
                <Input value={form.title} maxLength={120} autoComplete="off" onChange={(e) => patch({ title: e.target.value })} />
              </Field>
              <Field label="Note">
                <Textarea rows={2} value={form.note} maxLength={1000} onChange={(e) => patch({ note: e.target.value })} />
              </Field>
            </Group>

            <Group title="Days" id="days">
              {open ? (
                <Fixed lines={[shape.days, shape.hours, form.mode === "days" ? "" : form.onlyFree ? "Only times you are free" : "Every time, free or not"].filter(Boolean)}>
                  <div className="mt-1.5">
                    {/* The words start on the column's text edge: the press's own 8px padding taken back, the label set at its start. */}
                    <Button variant="ghost" size="xs" className="-ms-2" onClick={duplicate}>
                      <BusyLabel busy={pending === "duplicate"} label="Duplicate to change" align="start" />
                    </Button>
                  </div>
                </Fixed>
              ) : (
                <>
                  <ChoiceToggle label="Days" wrap value={form.mode} options={MODES} onChange={(mode) => patch({ mode })} className="w-full *:flex-1" />
                  <div>
                    {form.mode === "weekly" ? (
                      <WeekdayPicker value={form.weekdays} onChange={(weekdays) => patch({ weekdays })} invalid={!!errors.days} describedBy={errors.days ? "maker-days-error" : undefined} />
                    ) : (
                      <MonthPicker value={form.dates} today={day} onChange={(dates) => patch({ dates })} invalid={!!errors.days} describedBy={errors.days ? "maker-days-error" : undefined} />
                    )}
                    {errors.days ? (
                      <p id="maker-days-error" className="mt-1 text-xs text-destructive">
                        {errors.days}
                      </p>
                    ) : null}
                  </div>
                  {form.mode === "days" ? null : (
                    <>
                      {/* From, To and Each slot keep one row at every width: each is short ("12:30 PM", "30 min"). */}
                      <div className="grid grid-cols-3 gap-3">
                        <Field label="From">
                          <TimeField required value={form.from} aria-invalid={errors.window ? true : undefined} aria-describedby={errors.window ? "maker-window-error" : undefined} onChange={(from) => patch({ from })} />
                        </Field>
                        <Field label="To">
                          <TimeField required value={form.to} aria-invalid={errors.window ? true : undefined} aria-describedby={errors.window ? "maker-window-error" : undefined} onChange={(to) => patch({ to })} />
                        </Field>
                        <Field label="Each slot">
                          <ChoiceSelect label="Each slot" className="w-full" value={`${form.slot}` as `${MakerForm["slot"]}`} options={SLOTS} onChange={(slot) => patch({ slot: Number(slot) as MakerForm["slot"] })} />
                        </Field>
                      </div>
                      {errors.window ? (
                        <p id="maker-window-error" className="-mt-3 text-xs text-destructive">
                          {errors.window}
                        </p>
                      ) : null}
                      <FieldRow label="Only offer times I am free" description="Any job's calendar counts">
                        <Switch checked={form.onlyFree} onCheckedChange={(onlyFree) => patch({ onlyFree })} />
                      </FieldRow>
                    </>
                  )}
                </>
              )}
            </Group>

            <Group title="The meeting" id="meeting">
              {open ? (
                <>
                  <Fixed lines={[`${lengthWords(form.length)}, ${whereWords(form)}`, ...(chosen ? [chosen.label] : [])]} />
                  {/* A poll opened with no calendar can still be given one: a picked time needs it, and no answer hangs on it. */}
                  {!chosen && choices.length ? (
                    <Field label="Calendar" hint="A picked time is made here">
                      <ChoiceSelect label="Calendar" className="w-full" value={form.calendar} options={choices.map((c) => ({ value: targetKey(c.target), label: c.label }))} onChange={(calendar) => patch({ calendar })} />
                    </Field>
                  ) : null}
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Length">
                      <ChoiceSelect label="Length" className="w-full" value={String(form.length)} options={LENGTH_CHOICES} onChange={(length) => patch({ length: Number(length) })} />
                    </Field>
                    <Field label="Where">
                      <ChoiceSelect label="Where" className="w-full" value={form.where} options={where} onChange={(next) => patch({ where: next })} />
                    </Field>
                  </div>
                  {form.where === "place" ? (
                    <Field label="Place" error={errors.place}>
                      <Input value={form.placeText} maxLength={300} placeholder="A room or an address" onChange={(e) => patch({ placeText: e.target.value })} />
                    </Field>
                  ) : form.where === "phone" ? (
                    <FieldRow label="Who calls">
                      <ChoiceToggle
                        label="Who calls"
                        value={form.calls}
                        options={[
                          { value: "me", label: "I call them" },
                          { value: "them", label: "They call me" },
                        ]}
                        onChange={(calls) => patch({ calls })}
                      />
                    </FieldRow>
                  ) : null}
                  {choices.length > 1 || (!chosen && choices.length > 0) ? (
                    <Field label="Calendar">
                      <ChoiceSelect
                        label="Calendar"
                        className="w-full"
                        value={form.calendar}
                        options={choices.map((c) => ({ value: targetKey(c.target), label: c.label }))}
                        onChange={(calendar) => {
                          const makes = choices.find((c) => targetKey(c.target) === calendar)?.video ?? [];
                          patch({ calendar, where: fitWhere(form.where, makes) });
                        }}
                      />
                    </Field>
                  ) : choices.length === 0 ? (
                    <p data-no-calendar className="text-xs text-muted-foreground">
                      {jobNameNow(sector)} has no calendar that takes new events, so a picked time makes no meeting.
                    </p>
                  ) : null}
                </>
              )}
            </Group>

            <Group title="Asked" id="asked">
              <Asked invitees={form.invitees} onChange={(invitees) => patch({ invitees })} anyone={form.anyone} onAnyone={(anyone) => patch({ anyone })} people={people.status === "ready" ? people.value : []} error={errors.people} />
            </Group>

            <Group title="Before they answer" id="gate">
              <GateBuilder gate={form.gate} onChange={(gate) => patch({ gate })} confirm={confirm} onConfirm={(on) => patch({ confirm: on })} domainError={errors.domains} emailError={errors.email} readOnly={open} />
            </Group>

            <Group title="Answers" id="answers">
              <FieldRow label="People see each other's names" description="Never their addresses">
                <Switch checked={form.showNames} onCheckedChange={(showNames) => patch({ showNames })} />
              </FieldRow>
              <div className={TWO_ACROSS}>
                <Field label="Closes" error={errors.closes}>
                  <DateField value={form.closes} min={day} placeholder="Never" onChange={(closes) => patch({ closes })} />
                </Field>
                {open ? (
                  // Fixed once the poll is open: words under its label, as the poll's other fixed parts read.
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <span className="text-xs text-muted-foreground">Keep answers</span>
                    <span data-keep-fixed className="text-[13px] leading-5 text-foreground">{KEEP.find((k) => k.value === String(form.keepDays))?.label ?? `${form.keepDays} days after it closes`}</span>
                  </div>
                ) : (
                  <Field label="Keep answers">
                    <ChoiceSelect label="Keep answers" className="w-full" value={String(form.keepDays)} options={KEEP} onChange={(keepDays) => patch({ keepDays: Number(keepDays) })} />
                  </Field>
                )}
              </div>
              <div className="flex min-w-0 items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] leading-5 text-foreground">Mails this poll sends</p>
                  <p className="text-xs text-pretty text-muted-foreground">{confirm ? "The code" : "None: a picked time goes as your calendar's invitation"}</p>
                </div>
                {/* Read only when there is a mail to read. */}
                {confirm ? (
                  <Button variant="outline" size="sm" onClick={() => setMailsOpen(true)}>
                    Read
                  </Button>
                ) : null}
              </div>
            </Group>
          </div>
        </fieldset>
      </div>
      {error ? (
        <div data-maker-error className="px-5 pb-3">
          <ErrorLine error={error} />
        </div>
      ) : null}
      <DialogFooter
        start={
          (id && !open) || PREVIEW_ON ? (
            <>
              {id && !open ? <DeletePress disabled={held || pending !== null} onClick={remove} /> : null}
              {PREVIEW_ON ? <PreviewPress busy={pending === "preview"} compact={!!id && !open} disabled={held || pending !== null} onClick={() => void run("preview")} /> : null}
            </>
          ) : undefined
        }
        onCancel={() => closeThen(onClose)}
        busy={pending !== null && pending !== (open ? "save" : "publish")}
        pending={pending === (open ? "save" : "publish")}
        disabled={held}
        confirmLabel={open ? "Save" : "Publish"}
        onConfirm={() => void run(open ? "save" : "publish")}
      >
        {open ? null : (
          <Button variant="secondary" disabled={held || pending !== null} onClick={() => void run("draft")}>
            <BusyLabel busy={pending === "draft"} label="Save draft" />
          </Button>
        )}
      </DialogFooter>
      {mailsOpen ? <MailsDialog kind="poll" confirm={confirm} remind={null} account={null} onClose={() => setMailsOpen(false)} /> : null}
    </div>
  );
}

