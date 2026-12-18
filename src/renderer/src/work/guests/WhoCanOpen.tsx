import { useId, useState, type FormEvent } from "react";
import { accessRefusal, gated, sameAccess, tidyAccess, type GuestAccess } from "@shared/work/guestAccess";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { FieldRow } from "../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { ChoiceSelect } from "../../components/choice-select";
import { Input } from "../../components/ui/input";
import { registry } from "../../lib/connection";
import { hostFailure } from "../../lib/hostFailure";
import { domainsOf } from "../meet/model";
import type { GuestLinkRow } from "./api";

/**
 * Who may open a guest link, as he sets it (docs/DESIGN.md "Share"; the rule itself is shared/work/guestAccess.ts):
 * anyone with the link, these people (emails) or anyone at (domains). The one control, in the Share sheet's form and
 * in a made link's "Who can open…" dialog. A rule asks its guest to prove an address by a mailed code.
 */

type WhoKind = GuestAccess["kind"];

/** The control's state: the choice, and what is typed for each kind, so a change of mind loses nothing. */
export type Who = { kind: WhoKind; emails: string; domains: string };

/** Anyone with the link: a new link's rule unless he picks. */
export const ANYONE: Who = { kind: "anyone", emails: "", domains: "" };

const KINDS: { value: WhoKind; label: string }[] = [
  { value: "anyone", label: "Anyone with the link" },
  { value: "emails", label: "These people" },
  { value: "domain", label: "Anyone at" },
];

/** Addresses as typed, parted by spaces, commas or semicolons. */
const emailsOf = (text: string): string[] => text.split(/[\s,;]+/).filter(Boolean);

/** The rule the control stands for, as it is kept; `{kind: "anyone"}` for no rule. */
export function ruleOf(who: Who): GuestAccess {
  const typed: GuestAccess = who.kind === "emails" ? { kind: "emails", emails: emailsOf(who.emails) } : who.kind === "domain" ? { kind: "domain", domains: domainsOf(who.domains) } : { kind: "anyone" };
  // A kind with nothing named stays its kind, for the refusal to say what is missing.
  return tidyAccess(typed) ?? typed;
}

/** Why the rule cannot stand as typed, in guestAccess's words; null when it can. */
export const whoRefusal = (who: Who): string | null => accessRefusal(ruleOf(who));

/** A link's rule as the control holds it. */
export function whoOf(access: GuestAccess | null | undefined): Who {
  if (!gated(access)) return ANYONE;
  return access.kind === "emails" ? { ...ANYONE, kind: "emails", emails: access.emails.join(", ") } : { ...ANYONE, kind: "domain", domains: access.domains.join(", ") };
}

/**
 * The choice, and under it one field for the emails or the domains. In the sheet's form it is a `FieldRow` among the
 * form's rows; `bare` (the dialog, whose title names it) the choice fills the width with no label beside it. What is
 * wrong with the rule is said under the field once he has left it or pressed the verb (`tried`), and for a rule the
 * control opens on, never while he is still choosing.
 */
export function WhoCanOpen({ who, onChange, tried = false, bare = false }: { who: Who; onChange(who: Who): void; tried?: boolean; bare?: boolean }) {
  const field = who.kind === "emails" ? "emails" : "domains";
  const text = who[field];
  // A rule it opens on was left long ago: one that cannot stand is said at once.
  const [left, setLeft] = useState(() => text.trim() !== "");
  const errorId = useId();
  const error = who.kind !== "anyone" && (tried || (left && text.trim())) ? whoRefusal(who) : null;
  const choice = (
    <ChoiceSelect
      size={bare ? "default" : "sm"}
      label="Who can open"
      className={bare ? "w-full" : undefined}
      value={who.kind}
      options={KINDS}
      onChange={(kind) => {
        setLeft(false);
        onChange({ ...who, kind });
      }}
    />
  );
  const named =
    who.kind === "anyone" ? null : (
      // 8px under the choice it belongs to; in the form, 16px before the next row's words.
      <div data-who-field="" className={bare ? "flex flex-col gap-1" : "flex flex-col gap-1 pb-2"}>
        <Input
          aria-label={who.kind === "emails" ? "Emails" : "Domains"}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          value={text}
          placeholder={who.kind === "emails" ? "Email addresses" : "example.com"}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => onChange({ ...who, [field]: event.target.value })}
          onBlur={() => {
            setLeft(true);
            // As it is kept: lower case, each once.
            const rule = ruleOf(who);
            const kept = rule.kind === "emails" ? rule.emails : rule.kind === "domain" ? rule.domains : [];
            if (kept.join(", ") !== text) onChange({ ...who, [field]: kept.join(", ") });
          }}
        />
        {error ? (
          <p id={errorId} data-who-error="" className="-mt-0.5 text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  if (bare)
    return (
      <div data-who="" className="flex flex-col gap-2">
        {choice}
        {named}
      </div>
    );
  return (
    <>
      <FieldRow label="Who can open">{choice}</FieldRow>
      {named}
    </>
  );
}

/**
 * "Who can open…" on a made link: the rule alone, changed on Save (`work.guests.setAccess`). Save spins while the
 * host is asked; its refusal stays in the dialog with what he typed, and a rule that stands closes it, the row
 * reading again.
 */
export function WhoCanOpenDialog({ env, link, onSaved, onClose }: { env: string; link: Pick<GuestLinkRow, "id" | "name" | "access">; onSaved(): void; onClose(): void }) {
  const [pending, setPending] = useState(false);
  return (
    <Modal data-who-dialog="" onClose={onClose} busy={pending} title="Who can open" description={`Link for ${link.name}`} size="sm">
      <WhoBody env={env} link={link} pending={pending} onPending={setPending} onSaved={onSaved} onClose={onClose} />
    </Modal>
  );
}

function WhoBody({ env, link, pending, onPending, onSaved, onClose }: { env: string; link: Pick<GuestLinkRow, "id" | "name" | "access">; pending: boolean; onPending(pending: boolean): void; onSaved(): void; onClose(): void }) {
  const close = useModalClose();
  const [who, setWho] = useState(() => whoOf(link.access));
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = (): void => (close ? close(onClose) : onClose());
  const save = async (event: FormEvent): Promise<void> => {
    // Its own submit alone: the Share sheet it opens over hears nothing of it.
    event.preventDefault();
    event.stopPropagation();
    if (pending) return;
    setTried(true);
    if (whoRefusal(who)) return;
    const access = ruleOf(who);
    if (sameAccess(access, link.access)) return done();
    onPending(true);
    setError(null);
    try {
      await registry.linkOf(env).request("work.guests.setAccess", { linkId: link.id, access });
    } catch (err) {
      setError(hostFailure(env, err, "did not change who can open it", true));
      return onPending(false);
    }
    onPending(false);
    onSaved();
    done();
  };
  return (
    <form onSubmit={(event) => void save(event)}>
      <ModalBody>
        <WhoCanOpen bare who={who} onChange={setWho} tried={tried} />
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Save" pending={pending} />
    </form>
  );
}
