import { Fragment, useEffect, useRef, useState } from "react";
import type { SectorKey } from "@shared/work";
import { dateIn, hoursWords, type DayHours, type MeetSector, type PageDoc, type PageInput, type Rules } from "@shared/work/meet";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { openUrl } from "../../lib/native";
import { Field, FieldRow } from "../../chrome/DialogField";
import { useClosingDialog } from "../../chrome/Modal";
import { Pencil, Plus, X } from "../../chrome/icons";
import { ChoiceSelect } from "../../components/choice-select";
import { ChoiceToggle } from "../../components/choice-toggle";
import { Tip } from "../../components/tip";
import { BusyLabel, Button } from "../../components/ui/button";
import { DateField } from "../../components/ui/date-field";
import { GroupInput, Input, InputGroup } from "../../components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "../../components/ui/sheet";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { loadToast } from "../../components/ui/toaster";
import { EmptyState } from "../../surfaces/SurfaceSkeleton";
import { jobNameNow } from "../jobName";
import { DownLine } from "../shell/DownLine";
import { downOf } from "../shell/lifeosDown";
import type { LifeosSession } from "../shell/lifeos";
import { keepPlace, keptPlace } from "../shell/place";
import { meetErrorCode, meetErrorWords, meetWrites, PREVIEW_ON, previewAddress, useCalendars, useHours, useMeetOrigin, usePage, type Calendar } from "./data";
import { GateBuilder } from "./GateBuilder";
import { HoursDialog } from "./HoursDialog";
import { LengthDialog } from "./LengthDialog";
import { MailsDialog } from "./MailsDialog";
import { DeletePress, Fixed, Group, MakerBones, NARROW_FOOTER, PreviewPress, THREE_ACROSS, TWO_ACROSS } from "./MakerSheet";
import { fitWhere, targetKey } from "./model";
import {
  AHEAD_CHOICES,
  BUFFER_CHOICES,
  CAP_CHOICES,
  CHANGE_CHOICES,
  checkPage,
  EVERY_CHOICES,
  lengthLine,
  NOTICE_CHOICES,
  PAGE_KEPT_SHAPE,
  PAGE_RULES,
  pageConfirms,
  pageDefaults,
  pageFormOf,
  pageInputOf,
  pageKeptOf,
  PER_DAY_CHOICES,
  REMIND_CHOICES,
  withTitle,
  type LengthForm,
  type PageErrors,
  type PageForm,
  type PageKept,
} from "./pageModel";
import { openShare } from "./place";
import { removePage } from "./verbs";

/**
 * The maker for a booking page (docs/agents/work-meet.md "The page maker"; prototype maker.html, "Booking page"): the
 * same 480px sheet as a poll's, in the order he thinks: what and where it lives, its lengths, its open hours and
 * rules, what counts as busy, what a booking does, and what visitors fill in first. Defaults are the plan's (30
 * minutes, every 30, 15 free each side, 4 hours' notice, 30 days ahead, 4 a day, change until 12 hours before, books
 * at once, no reminder) under his last choices for the job. Publish is his press (`meet:publish`); a live page's
 * address is fixed.
 */

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const KEPT_KEY = "meet-page-maker";
const MODES = [
  { value: "instant", label: "Books at once" },
  { value: "ask", label: "Asks me first" },
] as const;

type Press = "draft" | "publish" | "save" | "preview" | "duplicate";

export interface PageMakerProps {
  env: string;
  workspaceId: string;
  sector: SectorKey;
  lifeos: LifeosSession;
  page: string | null;
  onClose: () => void;
}

export function PageMakerSheet(props: PageMakerProps) {
  const [pending, setPending] = useState<Press | null>(null);
  const { root, closeThen } = useClosingDialog(props.onClose, pending !== null);
  const inner = { ...props, pending, setPending, closeThen };
  return (
    <Sheet {...root}>
      <SheetContent side="right" width={480} showCloseButton={pending === null} aria-busy={pending ? true : undefined} className="@container/maker" data-meet-page-maker>
        {props.page ? <Existing {...inner} id={props.page} /> : <Ready {...inner} doc={null} />}
      </SheetContent>
    </Sheet>
  );
}

type Inner = PageMakerProps & { pending: Press | null; setPending: (p: Press | null) => void; closeThen: (then: () => void) => void };

function Existing({ id, ...props }: Inner & { id: string }) {
  const read = usePage(props.lifeos, id);
  if (read.status === "ready" && read.value) return <Ready {...props} doc={read.value} />;
  if (read.status === "loading") return <MakerBones title="Edit booking page" />;
  return (
    <>
      <SheetHeader>
        <SheetTitle>Booking page</SheetTitle>
      </SheetHeader>
      <EmptyState title={read.status === "failed" ? "The page did not load" : "This page is gone"} line={read.status === "failed" ? meetErrorWords(read.error, "LifeOS did not answer") : undefined} />
    </>
  );
}

/** Waits for the job's calendars and its saved hours, which the defaults read. */
function Ready(props: Inner & { doc: PageDoc | null }) {
  const calendars = useCalendars(props.lifeos, props.sector);
  const hours = useHours(props.lifeos, props.sector);
  const saved = hours.status === "ready" ? hours.value : hours.status === "failed" ? { hours: [], rules: PAGE_RULES } : null;
  if (calendars === null || saved === null) return <MakerBones title={props.doc ? "Edit booking page" : "New booking page"} />;
  return <Form {...props} calendars={calendars} saved={saved} />;
}

const today = (): string => dateIn(Date.now(), ZONE);

/** Saves the page, then opens it (Publish) or asks the host for its preview; a refusal ends it in his words, a taken address on its field. */
async function submit(press: Press, a: { lifeos: LifeosSession; env: string; workspaceId: string; sector: SectorKey; id: string | null; input: PageInput; publish: boolean }): Promise<{ saved?: { id: string; rev: number }; path?: string; preview?: string; failed?: string; taken?: true }> {
  const writes = meetWrites(a.lifeos);
  let saved: { id: string; rev: number };
  try {
    saved = await writes.savePage({ ...(a.id ? { id: a.id } : {}), sector: a.sector, page: a.input });
  } catch (err) {
    if (meetErrorCode(err) === "slug-taken") return { taken: true };
    return { failed: meetErrorWords(err, "LifeOS did not save the page") };
  }
  try {
    if (a.publish) return { saved, path: (await writes.publishPage({ id: saved.id, rev: saved.rev })).path };
    if (press === "preview") return { saved, preview: await previewAddress(a.env, a.workspaceId, "page", saved.id) };
  } catch (err) {
    return { saved, failed: meetErrorWords(err, a.publish ? "LifeOS did not open the page" : "The preview did not open") };
  }
  return { saved };
}

/** What Mails this page sends lists under its name. */
const mailsWords = (code: boolean, remind: number | null): string => [code ? "The code" : null, remind ? "the reminder" : null].filter(Boolean).join(" and ") || "None";

const takenWords = (taken: string | null, slug: string): string | undefined => (taken === slug ? "That address is taken. Pick another." : undefined);

/** The job's calendars, and the page's own when it writes to one LifeOS no longer lists (kept, never swapped). */
function choicesOf(calendars: Calendar[], doc: PageDoc | null): Calendar[] {
  const target = doc?.target;
  if (!target || calendars.some((c) => targetKey(c.target) === targetKey(target))) return calendars;
  // It keeps the links its lengths already make: no choice of theirs goes missing for a calendar LifeOS no longer lists.
  const video = [...new Set((doc?.types ?? []).flatMap((t) => (t.place.kind === "video" ? [t.place.video] : [])))];
  return [...calendars, { id: "kept", label: target.account, target, video }];
}

function Form({ env, workspaceId, sector, lifeos, doc, calendars, saved, pending, setPending, closeThen, onClose }: Inner & { doc: PageDoc | null; calendars: Calendar[]; saved: { hours: DayHours[]; rules: Rules } }) {
  const day = today();
  const [form, setForm] = useState<PageForm>(() => {
    if (doc) {
      const made = pageFormOf(doc);
      return made.calendar ? made : { ...made, calendar: targetKey((calendars.find((c) => c.main) ?? calendars[0])?.target) };
    }
    return pageDefaults(keptPlace<PageKept>(workspaceId, KEPT_KEY, PAGE_KEPT_SHAPE), calendars, saved.rules);
  });
  const [id, setId] = useState<string | null>(doc?._id ?? null);
  const [checked, setChecked] = useState<"draft" | "publish" | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState(0);
  const [jobHours, setJobHours] = useState(saved.hours);
  const [editing, setEditing] = useState<LengthForm | "new" | null>(null);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [mailsOpen, setMailsOpen] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const origin = useMeetOrigin(env);
  const patch = (p: Partial<PageForm>): void => setForm((f) => ({ ...f, ...p }));
  const published = !!doc && doc.state !== "draft";
  // The footer's own press: Save for a page already out, else Publish.
  const finish: Press = published ? "save" : "publish";
  const errors: PageErrors = checked ? checkPage(form, day, checked === "publish") : {};
  const slugError = errors.slug ?? takenWords(taken, form.slug);
  const choices = choicesOf(calendars, doc);
  const chosen = choices.find((c) => targetKey(c.target) === form.calendar);
  const video = chosen?.video ?? [];
  const confirm = pageConfirms(form);
  const host = origin ? origin.replace(/^https?:\/\//, "") : null;
  const ownHours = form.hours !== "saved";
  const shownHours = form.hours === "saved" ? jobHours : form.hours;

  useEffect(() => {
    if (!asked) return;
    const first = body.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    first?.scrollIntoView?.({ block: "center" });
    first?.focus({ preventScroll: true });
  }, [asked]);

  const run = async (press: Press): Promise<void> => {
    const publish = press === "publish";
    setChecked(press === "draft" ? "draft" : "publish");
    if (Object.keys(checkPage(form, day, press !== "draft")).length) return void setAsked((n) => n + 1);
    setPending(press);
    setError(null);
    const outcome = await submit(press, { lifeos, env, workspaceId, sector, id, input: pageInputOf(form, doc?.zone ?? ZONE, choices), publish });
    if (outcome.taken) {
      setPending(null);
      setTaken(form.slug);
      return void setAsked((n) => n + 1);
    }
    if (outcome.saved) {
      setId(outcome.saved.id);
      if (!published) keepPlace(workspaceId, KEPT_KEY, pageKeptOf(form) as Record<string, unknown>);
    }
    if (outcome.failed !== undefined || !outcome.saved) {
      setPending(null);
      return void setError(outcome.failed ?? null);
    }
    const made = outcome.saved;
    if (publish) return closeThen(() => openShare(workspaceId, { page: made.id }));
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

  const putLength = (length: LengthForm): void => {
    const at = editing === "new" || !editing ? -1 : form.lengths.findIndex((l) => l.id === editing.id);
    patch({ lengths: at < 0 ? [...form.lengths, length] : form.lengths.map((l, k) => (k === at ? length : l)) });
  };

  // A draft already saved can go from here: asked first, then the sheet closes on the list without it.
  const remove = (): void => {
    if (!id) return;
    void removePage(lifeos, { _id: id, title: form.title, state: "draft" }, () => closeThen(onClose));
  };

  const held = !lifeos.client;
  return (
    // In a narrow window the header's close stands for Cancel, so the footer's three verbs keep one line.
    <div className={`flex min-h-0 flex-1 flex-col ${NARROW_FOOTER}`}>
      <SheetHeader>
        <SheetTitle>{doc ? "Edit booking page" : "New booking page"}</SheetTitle>
      </SheetHeader>
      <div ref={body} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <fieldset disabled={pending !== null} data-page-fields className="m-0 min-w-0 border-0 p-0">
          <div className="flex flex-col gap-7 px-5 pb-6">
            {downOf(lifeos) ? <DownLine session={lifeos} /> : null}
            <Group id="what">
              <Field label="Title" error={errors.title}>
                <Input value={form.title} maxLength={120} autoComplete="off" onChange={(e) => setForm((f) => withTitle(f, e.target.value))} />
              </Field>
              {published ? (
                // Fixed once the page is out: words under its label, as an open poll's fixed parts read, never a field.
                <div className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-xs text-muted-foreground">Address</span>
                  <span data-address-fixed className="text-[13px] leading-5 text-foreground [overflow-wrap:anywhere]">{`${host ?? ""}/b/${form.slug}`}</span>
                </div>
              ) : (
              <Field label="Address" error={slugError}>
                {(
                  // The host and /b/ are the address's fixed start, set off by a hairline so an empty slug never reads as a placeholder.
                  <InputGroup leading={<span className="border-e border-border pe-2 text-[13px] text-muted-foreground">{host ? `${host}/b/` : "/b/"}</span>}>
                    <GroupInput
                      aria-label="Address"
                      value={form.slug}
                      maxLength={48}
                      spellCheck={false}
                      autoComplete="off"
                      aria-invalid={slugError ? true : undefined}
                      onChange={(e) => patch({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"), slugSet: true })}
                    />
                  </InputGroup>
                )}
              </Field>
              )}
              <Field label="Note">
                <Textarea rows={2} value={form.note} maxLength={2000} onChange={(e) => patch({ note: e.target.value })} />
              </Field>
            </Group>

            <Group title="Lengths" id="lengths">
              <div aria-invalid={errors.lengths ? true : undefined} className="divide-y divide-border rounded-lg border border-border">
                {form.lengths.map((l) => (
                  // A length's words are its news and wrap whole (a long place); its questions are a muted line under them.
                  <div key={l.id} data-length={l.id} className="flex min-h-9 min-w-0 items-start gap-2 py-1.5 ps-3 pe-1.5 text-[13px] leading-5">
                    <span className="flex min-w-0 flex-1 flex-col py-0.5">
                      <span className="break-words text-foreground">{lengthLine(l)}</span>
                      {l.questions.length ? <span className="text-xs text-muted-foreground">{l.questions.length === 1 ? "1 question" : `${l.questions.length} questions`}</span> : null}
                    </span>
                    <Tip label="Edit">
                      <Button variant="ghost" size="icon-xs" aria-label={`Edit ${lengthLine(l)}`} onClick={() => setEditing(l)}>
                        <Pencil />
                      </Button>
                    </Tip>
                    {form.lengths.length > 1 ? (
                      <Tip label="Remove">
                        <Button variant="ghost" size="icon-xs" aria-label={`Remove ${lengthLine(l)}`} className="text-muted-foreground hover:text-destructive" onClick={() => patch({ lengths: form.lengths.filter((x) => x.id !== l.id) })}>
                          <X />
                        </Button>
                      </Tip>
                    ) : null}
                  </div>
                ))}
              </div>
              {errors.lengths ? <p className="-mt-2 text-xs text-destructive">{errors.lengths}</p> : null}
              {form.lengths.length < 10 ? (
                <div className="-mt-2">
                  <Button variant="ghost" size="sm" className="-ms-2.5" onClick={() => setEditing("new")}>
                    <Plus />
                    Add a length
                  </Button>
                </div>
              ) : null}
            </Group>

            <Group title="Open hours" id="hours">
              <ChoiceToggle
                label="Open hours"
                value={ownHours ? "own" : "saved"}
                options={[
                  { value: "saved", label: "The job's hours" },
                  { value: "own", label: "This page's own" },
                ]}
                onChange={(next) => patch({ hours: next === "saved" ? "saved" : jobHours.map((d) => d.map((r) => ({ ...r }))) })}
                className="w-full *:flex-1"
              />
              <div className="flex min-w-0 items-center gap-3">
                <p data-hours-line aria-invalid={errors.hours ? true : undefined} className="min-w-0 flex-1 text-[13px] leading-5 text-foreground">
                  {/* A line breaks between runs of days, never inside one ("Fri 9:00 AM to 12:00 PM" stays whole). */}
                  {hoursWords(shownHours)
                    .split(", ")
                    .map((run, i, all) => (
                      // The space after a comma stands outside the run: it is the one place the line may break.
                      <Fragment key={i}>
                        <span className="whitespace-nowrap">
                          {run}
                          {i < all.length - 1 ? "," : ""}
                        </span>
                        {i < all.length - 1 ? " " : null}
                      </Fragment>
                    ))}
                </p>
                <Button variant="outline" size="sm" onClick={() => setHoursOpen(true)}>
                  Edit
                </Button>
              </div>
              {errors.hours ? <p className="-mt-2 text-xs text-destructive">{errors.hours}</p> : null}
              <div className={THREE_ACROSS}>
                <Field label="Free before">
                  <ChoiceSelect label="Free before" className="w-full" value={String(form.rules.before)} options={BUFFER_CHOICES} onChange={(v) => patch({ rules: { ...form.rules, before: Number(v) } })} />
                </Field>
                <Field label="Free after">
                  <ChoiceSelect label="Free after" className="w-full" value={String(form.rules.after)} options={BUFFER_CHOICES} onChange={(v) => patch({ rules: { ...form.rules, after: Number(v) } })} />
                </Field>
                <Field label="Starts every">
                  <ChoiceSelect label="Starts every" className="w-full" value={String(form.rules.startEvery)} options={EVERY_CHOICES} onChange={(v) => patch({ rules: { ...form.rules, startEvery: Number(v) } })} />
                </Field>
                <Field label="Notice">
                  <ChoiceSelect label="Notice" className="w-full" value={String(form.rules.notice)} options={NOTICE_CHOICES} onChange={(v) => patch({ rules: { ...form.rules, notice: Number(v) } })} />
                </Field>
                <Field label="Open ahead">
                  <ChoiceSelect label="Open ahead" className="w-full" value={String(form.rules.horizonDays)} options={AHEAD_CHOICES} onChange={(v) => patch({ rules: { ...form.rules, horizonDays: Number(v) } })} />
                </Field>
                <Field label="Bookings a day">
                  <ChoiceSelect
                    label="Bookings a day"
                    className="w-full"
                    value={String(form.rules.perDay ?? 0)}
                    options={PER_DAY_CHOICES}
                    onChange={(v) => {
                      const { perDay: _drop, ...rest } = form.rules;
                      patch({ rules: Number(v) ? { ...rest, perDay: Number(v) } : rest });
                    }}
                  />
                </Field>
              </div>
            </Group>

            <Group title="Busy when" id="busy">
              <FieldRow label="Any job's calendar has an event" description="Only its time counts, never what it is">
                <Switch checked={form.rules.busySectors.length === 0} onCheckedChange={(all) => patch({ rules: { ...form.rules, busySectors: all ? [] : [sector as MeetSector] } })} />
              </FieldRow>
              <FieldRow label="A tentative event counts">
                <Switch checked={form.rules.tentativeBusy} onCheckedChange={(on) => patch({ rules: { ...form.rules, tentativeBusy: on } })} />
              </FieldRow>
              <FieldRow label="An all-day event counts">
                <Switch checked={form.rules.allDayBusy} onCheckedChange={(on) => patch({ rules: { ...form.rules, allDayBusy: on } })} />
              </FieldRow>
            </Group>

            <Group title="When someone books" id="booking">
              <ChoiceToggle label="When someone books" value={form.mode} options={MODES} onChange={(mode) => patch({ mode })} className="w-full *:flex-1" />
              {choices.length > 1 || (!chosen && choices.length > 0) ? (
                <Field label="Calendar" hint={sector === "purdue" ? "Purdue's calendar can be 15 minutes behind" : undefined}>
                  <ChoiceSelect
                    label="Calendar"
                    className="w-full"
                    value={form.calendar}
                    options={choices.map((c) => ({ value: targetKey(c.target), label: c.label }))}
                    onChange={(calendar) => {
                      // Each length's link follows what the new calendar makes (Meet on Google, Teams on Outlook).
                      const makes = choices.find((c) => targetKey(c.target) === calendar)?.video ?? [];
                      patch({ calendar, lengths: form.lengths.map((l) => ({ ...l, where: fitWhere(l.where, makes) })) });
                    }}
                  />
                </Field>
              ) : chosen ? (
                <Fixed lines={[chosen.label, ...(sector === "purdue" ? ["Purdue's calendar can be 15 minutes behind"] : [])]} />
              ) : (
                <p data-no-calendar className="text-xs text-muted-foreground">
                  {jobNameNow(sector)} has no calendar that takes new events, so a booking makes no meeting.
                </p>
              )}
              <div className={TWO_ACROSS}>
                <Field label="They may change or cancel">
                  <ChoiceSelect label="They may change or cancel" className="w-full" value={String(form.changeUntil ?? -1)} options={CHANGE_CHOICES} onChange={(v) => patch({ changeUntil: Number(v) < 0 ? null : Number(v) })} />
                </Field>
                <Field label="Remind them">
                  <ChoiceSelect label="Remind them" className="w-full" value={String(form.remind ?? 0)} options={REMIND_CHOICES} onChange={(v) => patch({ remind: Number(v) || null })} />
                </Field>
                <Field label="Ends" error={errors.ends}>
                  <DateField value={form.ends} min={day} placeholder="No end date" onChange={(ends) => patch({ ends })} />
                </Field>
                <Field label="Bookings in all">
                  <ChoiceSelect label="Bookings in all" className="w-full" value={String(form.maxBookings ?? 0)} options={CAP_CHOICES} onChange={(v) => patch({ maxBookings: Number(v) || null })} />
                </Field>
              </div>
              <div className="flex min-w-0 items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] leading-5 text-foreground">Mails this page sends</p>
                  <p className="text-xs text-muted-foreground">{confirm || form.remind ? mailsWords(confirm, form.remind) : "None: bookings go as your calendar's own invitations"}</p>
                </div>
                {/* Read only when there is a mail to read. */}
                {confirm || form.remind ? (
                  <Button variant="outline" size="sm" onClick={() => setMailsOpen(true)}>
                    Read
                  </Button>
                ) : null}
              </div>
            </Group>

            <Group title="Before they book" id="gate">
              <GateBuilder gate={form.gate} onChange={(gate) => patch({ gate })} confirm={confirm} onConfirm={(on) => patch({ confirm: on })} />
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
          (id && !published) || PREVIEW_ON ? (
            <>
              {id && !published ? <DeletePress disabled={held || pending !== null} onClick={remove} /> : null}
              {PREVIEW_ON ? <PreviewPress busy={pending === "preview"} compact={!!id && !published} disabled={held || pending !== null} onClick={() => void run("preview")} /> : null}
            </>
          ) : undefined
        }
        onCancel={() => closeThen(onClose)}
        busy={pending !== null && pending !== finish}
        pending={pending === finish}
        disabled={held}
        confirmLabel={published ? "Save" : "Publish"}
        onConfirm={() => void run(finish)}
      >
        {published ? null : (
          <Button variant="secondary" disabled={held || pending !== null} onClick={() => void run("draft")}>
            <BusyLabel busy={pending === "draft"} label="Save draft" />
          </Button>
        )}
      </DialogFooter>
      {editing ? <LengthDialog length={editing === "new" ? null : editing} taken={form.lengths.map((l) => l.id)} video={video} onSave={putLength} onClose={() => setEditing(null)} /> : null}
      {hoursOpen ? (
        <HoursDialog
          title={ownHours ? "This page's hours" : `${jobNameNow(sector)} hours`}
          hours={shownHours}
          onClose={() => setHoursOpen(false)}
          onSave={async (hours) => {
            if (ownHours) return patch({ hours });
            // The job's saved hours are LifeOS's: every page that uses them takes the change.
            await meetWrites(lifeos)
              .saveHours(sector, hours, saved.rules)
              .catch((err: unknown) => {
                throw new Error(meetErrorWords(err, "LifeOS did not save the hours"));
              });
            setJobHours(hours);
          }}
        />
      ) : null}
      {mailsOpen ? <MailsDialog kind="page" confirm={confirm} remind={form.remind} account={null} onClose={() => setMailsOpen(false)} /> : null}
    </div>
  );
}

