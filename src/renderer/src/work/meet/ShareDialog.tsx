import { Fragment, useEffect, useLayoutEffect, useState } from "react";
import QRCode from "qrcode";
import type { SectorKey } from "@shared/work";
import { closesWords, newSecret, pageAddress, pollAddress, publicAddress, type PageDoc, type PollDoc } from "@shared/work/meet";
import { DialogFooter } from "../../chrome/ConfirmDialog";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { Field } from "../../chrome/DialogField";
import { Check, Copy } from "../../chrome/icons";
import { Bone, Region } from "../../components/bones";
import { Tip } from "../../components/tip";
import { BusyLabel, Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { SwapIcon } from "../../motion/IconSwap";
import { sayError } from "../canvas/frame";
import { QrCode } from "../icons";
import { refreshLifeos, type LifeosSession } from "../shell/lifeos";
import { ChoiceCombobox } from "../../components/choice-combobox";
import { draftMail, LIVE, meetErrorWords, meetWrites, useMeetOrigin, useMeetOriginRead, usePage, usePeople, usePoll } from "./data";
import { lengthFormOf, lengthNames, nameFitsColumn } from "./pageModel";

/**
 * After Publish, and Share on a poll's report (docs/agents/work-meet.md "Sharing"): the poll's address with Copy, its
 * QR code to show or copy as a picture, and a mail to the people asked as a draft in the job's own Mail, which
 * sends nothing until his Send there. With no public origin on any host the address is not offered at all.
 */

export interface ShareDialogProps {
  env: string;
  workspaceId: string;
  sector: SectorKey;
  lifeos: LifeosSession;
  poll: string;
  /** the address's path as Publish answered it; null from the report, which reads the poll's own */
  path: string | null;
  onClose: () => void;
}

/** The mail line's words: one person by name, more by their count. */
export const mailWords = (invitees: readonly { name: string }[]): string => (invitees.length === 1 ? `Mail ${invitees[0]!.name}` : `Mail the ${invitees.length} people asked`);

/** The mail to the people asked: his title as the subject, the address and the close day in the body, nothing a visitor wrote. */
export function inviteMail(doc: Pick<PollDoc, "title" | "invitees" | "closesAt" | "zone">, address: string, now = Date.now()): { to: string[]; subject: string; body: string } {
  const closes = doc.closesAt ? ` It closes ${closesWords(doc.closesAt, now, doc.zone)}.` : "";
  return {
    to: doc.invitees.map((p) => p.email),
    subject: doc.title,
    body: `When are you free for ${doc.title}? Mark the times that work for you:\n\n${address}\n\n${closes.trim()}`.trimEnd(),
  };
}

/**
 * An address as words that wrap whole in a narrow window: a break falls after a slash, never inside a part
 * ("intro-call" moves to the next line as one word), unless the part is wider than the address's column (a long slug,
 * a one-person link's secret): only then does it wrap inside itself. Each part is an inline block as wide as its words
 * and no wider than the column, so the layout, not a count of characters, decides; a part that must wrap breaks after
 * a dot or a hyphen first ("meet.example." over "com"). Its scheme is left to Copy, which copies the whole address.
 */
function Breakable({ address, className }: { address: string; className?: string }) {
  const parts = address.replace(/^https?:\/\//, "").split("/");
  return (
    <span data-address-words className={cn("min-w-0 flex-1 text-[13px] leading-5 tabular-nums select-all", className)}>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? "/" : null}
          {i > 0 ? <wbr /> : null}
          <span data-address-part className="inline-block max-w-full align-top [overflow-wrap:anywhere]">
            {part.split(".").map((piece, j) => (
              <Fragment key={j}>
                {j > 0 ? "." : null}
                {j > 0 ? <wbr /> : null}
                {piece}
              </Fragment>
            ))}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

/** "Copied" for 1.5 s after the last press: a second press starts the time again, never ending it early. */
function useCopied(): [boolean, () => void] {
  const [press, setPress] = useState(0);
  useEffect(() => {
    if (!press) return;
    const t = setTimeout(() => setPress(0), 1500);
    return () => clearTimeout(t);
  }, [press]);
  return [press > 0, () => setPress((n) => n + 1)];
}

/** Copy's word, always as wide as "Copied" (an unseen copy in the same cell), so a press never moves the address beside it. */
function CopyWord({ copied }: { copied: boolean }) {
  return <span data-copy-word className="grid text-start before:invisible before:h-0 before:overflow-hidden before:content-['Copied']">{copied ? "Copied" : "Copy"}</span>;
}

type OriginRead = ReturnType<typeof useMeetOriginRead>;
type Read = { status: "loading" } | { status: "ready"; value: unknown } | { status: "failed"; error: string };

/** Why there is no address to show: its title, its one line, and what Retry asks again (the hosts, or LifeOS). */
type Missing = { title: string; line: string; retry?: "hosts" | "read" };

/**
 * Each case in its own words, its state in the dialog's title: a host that did not answer, so the address could not
 * be checked (Retry asks the hosts again); every host answered with none (set it up); LifeOS refused the read (Retry);
 * the poll or page gone. Null while there is an address, or while it is still asked.
 */
export function missingOf(origin: OriginRead, read: Read, what: "poll" | "page", needsRead: boolean): Missing | null {
  if (origin.origin === undefined) return null;
  if (origin.origin === null)
    return origin.unchecked
      ? { title: "The address could not be checked", line: "A computer did not answer.", retry: "hosts" }
      : { title: "No address to share yet", line: "No computer has a public address for meeting pages." };
  if (!needsRead) return null;
  if (read.status === "failed") return { title: "The link could not be read", line: meetErrorWords(read.error, "LifeOS did not answer"), retry: "read" };
  if (read.status === "ready" && read.value === null) return { title: what === "poll" ? "This poll is gone" : "This booking page is gone", line: "Its link no longer opens." };
  return null;
}

/** The missing address's one line, and Retry where asking again can help. */
function NoAddress({ missing, origin, env, again }: { missing: Missing | null; origin: OriginRead; env: string; again: () => void }) {
  const [retrying, setRetrying] = useState(false);
  if (!missing) return <p className="text-[13px] leading-5 text-muted-foreground">Not shared yet</p>;
  return (
    <div data-meet-missing={missing.retry ?? "none"} className="flex min-w-0 items-center gap-3">
      <p className="min-w-0 flex-1 text-[13px] leading-5 text-pretty text-muted-foreground">{missing.line}</p>
      {missing.retry ? (
        <Button
          variant="secondary"
          size="sm"
          disabled={retrying}
          onClick={() => {
            if (missing.retry === "hosts") return origin.again();
            setRetrying(true);
            void refreshLifeos(env)
              .catch(() => undefined)
              .finally(again);
          }}
        >
          <BusyLabel busy={retrying} label="Retry" />
        </Button>
      ) : null}
    </div>
  );
}

export function ShareDialog(props: ShareDialogProps) {
  const origin = useMeetOriginRead(props.env);
  // A failed read is asked again from scratch: Retry wakes the session, then the body reads anew.
  const [round, setRound] = useState(0);
  // What the body finds missing names the dialog: never a success ("The poll is open") it cannot keep.
  const [missing, setMissing] = useState<string | null>(null);
  return (
    <Modal onClose={props.onClose} title={missing ?? (props.path ? "The poll is open" : "Share")} size="sm" data-meet-share="">
      <Body key={round} {...props} origin={origin} again={() => setRound((n) => n + 1)} onMissing={setMissing} />
    </Modal>
  );
}

function Body({ env, workspaceId, lifeos, poll, path, onClose, origin: originRead, again, onMissing }: ShareDialogProps & { origin: OriginRead; again: () => void; onMissing: (title: string | null) => void }) {
  const close = useModalClose();
  const origin = originRead.origin;
  const read = usePoll(lifeos, poll);
  const doc = read.status === "ready" ? read.value : null;
  const address = origin ? (path ? publicAddress(origin, path) : pollAddress(origin, doc?.publicId)) : null;
  const waiting = origin === undefined || (!path && read.status === "loading");
  const missing = address ? null : missingOf(originRead, read, "poll", !path);
  // While it is asked again (Retry) the title keeps the last answer; only what is found changes it.
  useLayoutEffect(() => {
    if (!waiting) onMissing(missing?.title ?? null);
  }, [waiting, missing?.title, onMissing]);
  const [copied, markCopied] = useCopied();
  const [qr, setQr] = useState(false);
  const copy = (): void => {
    if (!address) return;
    navigator.clipboard.writeText(address).then(
      () => markCopied(),
      (err: unknown) => sayError(err, "Couldn't copy the address"),
    );
  };
  const people = doc?.invitees.length ?? 0;
  const done = (): void => (close ? close(onClose) : onClose());
  return (
    <>
      <ModalBody>
        <Region loading={waiting} label="Reading the address" bones={<Bone className="h-8 w-full rounded-lg" />}>
          {address ? (
            <div className="flex flex-col gap-3">
              {/* The address as guests' links draw theirs (work/guests/Share.tsx), its scheme left to Copy: the words, Copy, the QR. */}
              <div data-meet-address className="flex min-h-9 min-w-0 items-center gap-1 rounded-lg border border-input py-1 ps-3 pe-1">
                <Breakable address={address} />
                <Button variant="ghost" size="xs" aria-label={`${copied ? "Copied" : "Copy"} the poll's address`} onClick={copy}>
                  <SwapIcon swapped={copied} from={<Copy />} to={<Check />} />
                  <CopyWord copied={copied} />
                </Button>
                <Tip label={qr ? "Hide the QR code" : "Show the QR code"}>
                  <Button variant="ghost" size="icon-xs" aria-label="QR code" aria-pressed={qr} className={cn(qr && "bg-muted")} onClick={() => setQr(!qr)}>
                    <QrCode />
                  </Button>
                </Tip>
              </div>
              {qr ? <Qr link={address} /> : null}
            </div>
          ) : (
            <NoAddress missing={missing} origin={originRead} env={env} again={again} />
          )}
        </Region>
        {/* Asking people to mark their times is true only while the poll takes answers. */}
        {address && doc && people > 0 && doc.state === "open" ? (
          <div data-meet-mail className="flex min-w-0 items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] leading-5 text-foreground">{mailWords(doc.invitees)}</p>
              <p className="text-xs text-muted-foreground">Opens a draft in Mail</p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                draftMail(workspaceId, inviteMail(doc, address));
                done();
              }}
            >
              Draft mail
            </Button>
          </div>
        ) : null}
      </ModalBody>
      <DialogFooter confirmLabel="Done" onConfirm={done} />
    </>
  );
}

/** A length's row with its address under its label, Copy at the label's end: always (`STACKED`), or in a narrow dialog. */
const STACKED = { row: "flex-wrap gap-y-0 pb-2.5", label: "min-w-0 flex-1", words: "order-last basis-full" };
const NARROW = { row: "@max-[20rem]/share:flex-wrap @max-[20rem]/share:gap-y-0 @max-[20rem]/share:pb-2.5", label: "@max-[20rem]/share:flex-1", words: "@max-[20rem]/share:order-last @max-[20rem]/share:basis-full" };

/**
 * One address as words to select, with Copy: a length's own under its page's. In a narrow dialog (the list's container
 * under 20rem) a length's address goes under its label, the row's whole width, with Copy kept at the label's end.
 */
function AddressRow({ label, what, address, stacked = false }: { label?: string; what?: string; address: string; stacked?: boolean }) {
  const [copied, markCopied] = useCopied();
  // Its press is named for its own address, in the word it shows: "Copy the address for 30 min", then "Copied …".
  const named = label ? `the address for ${label}` : (what ?? "the address");
  return (
    <div data-meet-address={label ?? ""} className={cn("flex min-h-9 min-w-0 items-center gap-2 rounded-lg border border-input py-1 ps-3 pe-1", label && (stacked ? STACKED.row : NARROW.row))}>
      {label ? <span className={cn("text-xs text-muted-foreground tabular-nums", stacked ? STACKED.label : cn("w-12 shrink-0", NARROW.label))}>{label}</span> : null}
      <Breakable address={address} className={label ? (stacked ? STACKED.words : NARROW.words) : undefined} />
      <Button
        variant="ghost"
        size="xs"
        aria-label={`${copied ? "Copied" : "Copy"} ${named}`}
        onClick={() =>
          navigator.clipboard.writeText(address).then(
            () => markCopied(),
            (err: unknown) => sayError(err, "Couldn't copy the address"),
          )
        }
      >
        <SwapIcon swapped={copied} from={<Copy />} to={<Check />} />
        <CopyWord copied={copied} />
      </Button>
    </div>
  );
}

/**


 */
function LengthRows({ origin, doc }: { origin: string; doc: PageDoc }) {
  const names = lengthNames(doc.types.map(lengthFormOf));
  // Side by side only while every name fits the name column; one longer ("1 hr 30 min", a place) stacks every row alike.
  const stacked = !names.every(nameFitsColumn);
  return doc.types.map((t, i) => <AddressRow key={t.id} label={names[i]} stacked={stacked} address={pageAddress(origin, doc.slug, t.id)} />);
}

/** A booking page's addresses (docs/agents/work-meet.md "Sharing"): the page's, each length's straight to it, and a link for one person once that is live. */
export function SharePageDialog({ env, sector, lifeos, page, onClose }: { env: string; workspaceId: string; sector: ShareDialogProps["sector"]; lifeos: LifeosSession; page: string; onClose: () => void }) {
  const [making, setMaking] = useState(false);
  const [round, setRound] = useState(0);
  // A failed read of the people is asked again from scratch: Retry wakes the session, then the picker reads anew.
  const [peopleRound, setPeopleRound] = useState(0);
  const origin = useMeetOriginRead(env);
  const [missing, setMissing] = useState<string | null>(null);
  return (
    <Modal onClose={onClose} title={making ? "A link for one person" : (missing ?? "Share")} size="sm" data-meet-share-page="">
      {making ? <PersonalLink key={peopleRound} env={env} lifeos={lifeos} sector={sector} page={page} onBack={() => setMaking(false)} again={() => setPeopleRound((n) => n + 1)} /> : <PageBody key={round} env={env} lifeos={lifeos} page={page} origin={origin} onPersonal={() => setMaking(true)} onClose={onClose} again={() => setRound((n) => n + 1)} onMissing={setMissing} />}
    </Modal>
  );
}

function PageBody({ env, lifeos, page, origin: originRead, onPersonal, onClose, again, onMissing }: { env: string; lifeos: LifeosSession; page: string; origin: OriginRead; onPersonal: () => void; onClose: () => void; again: () => void; onMissing: (title: string | null) => void }) {
  const close = useModalClose();
  const origin = originRead.origin;
  const read = usePage(lifeos, page);
  const doc = read.status === "ready" ? read.value : null;
  const waiting = origin === undefined || read.status === "loading";
  const missing = origin && doc ? null : missingOf(originRead, read, "page", true);
  useLayoutEffect(() => {
    if (!waiting) onMissing(missing?.title ?? null);
  }, [waiting, missing?.title, onMissing]);
  return (
    <>
      <ModalBody>
        <Region loading={waiting} label="Reading the address" bones={<Bone className="h-8 w-full rounded-lg" />}>
          {origin && doc ? (
            <div className="@container/share flex flex-col gap-2">
              <AddressRow what="the page's address" address={pageAddress(origin, doc.slug)} />
              {doc.types.length > 1 ? (
                <>
                  <p className="mt-2 text-xs text-muted-foreground">Straight to one length</p>
                  <LengthRows origin={origin} doc={doc} />
                </>
              ) : null}
            </div>
          ) : (
            <NoAddress missing={missing} origin={originRead} env={env} again={again} />
          )}
        </Region>
        {origin && doc && LIVE.personalLink ? (
          <div data-meet-personal className="flex min-w-0 items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] leading-5 text-foreground">A link for one person</p>
              <p className="text-xs text-pretty text-muted-foreground">Works once, for 14 days, with no questions</p>
            </div>
            <Button variant="secondary" size="sm" onClick={onPersonal}>
              Make…
            </Button>
          </div>
        ) : null}
      </ModalBody>
      <DialogFooter confirmLabel="Done" onConfirm={() => (close ? close(onClose) : onClose())} />
    </>
  );
}

/**
 * A link for one person (`meet:personalLink`): he picks someone of the job's People; the secret is made here (32
 * random bytes) and the address shown once, his alone to copy. It skips the questions, works once and lasts 14 days.
 */
function PersonalLink({ env, lifeos, sector, page, onBack, again }: { env: string; lifeos: LifeosSession; sector: ShareDialogProps["sector"]; page: string; onBack: () => void; again: () => void }) {
  const people = usePeople(lifeos, sector);
  const read = usePage(lifeos, page);
  const origin = useMeetOrigin(env);
  const [person, setPerson] = useState("");
  const [made, setMade] = useState<{ address: string; expiresAt: number } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = people.status === "ready" ? people.value.filter((p) => p.emails.length) : [];
  const make = (): void => {
    const doc = read.status === "ready" ? read.value : null;
    if (!person || !doc || !origin) return;
    const secret = newSecret();
    setPending(true);
    setError(null);
    meetWrites(lifeos)
      .personalLink(doc._id, person, secret)
      .then(
        ({ expiresAt }) => {
          setPending(false);
          setMade({ address: `${pageAddress(origin, doc.slug)}#i=${secret}`, expiresAt });
        },
        (err: unknown) => {
          setPending(false);
          setError(meetErrorWords(err, "LifeOS did not make the link"));
        },
      );
  };
  return (
    <>
      <ModalBody>
        {made ? (
          <>
            <AddressRow what="the link" address={made.address} />
            <p className="text-xs text-muted-foreground">Shown this once. It works one time, until {new Date(made.expiresAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}.</p>
          </>
        ) : (
          <Field label="For">
            {/* While the people are read, their bones; a read LifeOS refused, its reason with Retry; no one with an
                address, that line; else the picker, whose trigger says what it wants before a pick. */}
            <Region loading={people.status === "loading"} label="Reading the people" bones={<Bone className="h-8 w-full rounded-lg" />}>
              {people.status === "failed" ? (
                <NoAddress missing={{ title: "", line: meetErrorWords(people.error, "LifeOS did not answer"), retry: "read" }} origin={NO_ORIGIN} env={env} again={again} />
              ) : rows.length ? (
                <ChoiceCombobox label="For" className="w-full" value={person || "Pick someone in this job"} options={rows.map((p) => ({ value: p._id, label: `${p.name}, ${p.emails[0]}` }))} onChange={setPerson} />
              ) : people.status === "ready" ? (
                <p data-meet-nobody className="text-[13px] leading-5 text-muted-foreground">No one in this job has an email address</p>
              ) : null}
            </Region>
          </Field>
        )}
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </ModalBody>
      {made ? <DialogFooter confirmLabel="Done" onConfirm={onBack} /> : <DialogFooter onCancel={onBack} confirmLabel="Make the link" pending={pending} disabled={!person} onConfirm={make} />}
    </>
  );
}

/** No hosts to ask: the picker's Retry asks LifeOS again, never the hosts. */
const NO_ORIGIN: OriginRead = { origin: null, unchecked: false, again: () => {} };

/** The address as a QR code, drawn here from the link alone, with Copy picture under it. */
function Qr({ link }: { link: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [copied, markCopied] = useCopied();
  useEffect(() => {
    let on = true;
    // Black on white, the library's own, with the standard four-module white border: a scanner reads it in either theme.
    void QRCode.toDataURL(link, { margin: 4, width: 320 }).then(
      (url) => on && setSrc(url),
      () => on && sayError(null, "Couldn't draw the QR code"),
    );
    return () => {
      on = false;
    };
  }, [link]);
  const copy = async (): Promise<void> => {
    if (!src) return;
    try {
      const blob = await (await fetch(src)).blob();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      markCopied();
    } catch (err) {
      sayError(err, "Couldn't copy the picture");
    }
  };
  return (
    <div data-meet-qr className="flex items-end gap-3">
      <Region loading={!src} label="Drawing the QR code" bones={<Bone className="size-40 rounded-md" />}>
        {src ? <img src={src} alt={`QR code for ${link}`} width={160} height={160} className="size-40 rounded-md outline outline-1 -outline-offset-1 outline-image-outline" /> : null}
      </Region>
      <Button variant="ghost" size="xs" disabled={!src} onClick={() => void copy()}>
        <SwapIcon swapped={copied} from={<Copy />} to={<Check />} />
        {copied ? "Copied" : "Copy picture"}
      </Button>
    </div>
  );
}
