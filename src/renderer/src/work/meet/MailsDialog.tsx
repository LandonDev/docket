import { DialogFooter } from "../../chrome/ConfirmDialog";
import { Modal, ModalBody } from "../../chrome/Modal";
import { minutesWords } from "./pageModel";

/**
 * Mails a poll or a page sends by itself (the plan's section 10): the fixed words of each, from the job's own account,
 * so he reads what goes out on his Publish before he presses it. Only the confirmation code (and a page's reminder,
 * when one is set); a booked, moved or cancelled notice is the calendar's own invitation, not a mail of this.
 */

/** The code mail's words, as LifeOS sends them (reports/backend.md). */
export const CODE_SUBJECT = "123456 is your confirmation code";
export const CODE_BODY = "Your confirmation code is 123456. It works for ten minutes. If you did not ask for it, you can ignore this mail.";

export function MailsDialog({ kind, confirm, remind, account, onClose }: { kind: "poll" | "page"; confirm: boolean; remind: number | null; account: string | null; onClose: () => void }) {
  const from = account ? `From ${account}` : "From the job's own account";
  return (
    <Modal onClose={onClose} title={kind === "poll" ? "Mails this poll sends" : "Mails this page sends"} size="sm" data-meet-mails="">
      <ModalBody className="gap-5">
        {confirm ? (
          <Mail title="The confirmation code" when={`When someone gives their address. ${from}.`} subject={CODE_SUBJECT} body={CODE_BODY} />
        ) : null}
        {kind === "page" && remind ? (
          <Mail title="The reminder" when={`${minutesWords(remind)} before each meeting. ${from}.`} body="The meeting's time, where it is, and the link to change or cancel it." />
        ) : null}
        {!confirm && !(kind === "page" && remind) ? <p className="text-[13px] leading-5 text-foreground">{kind === "poll" ? "This poll sends no mail by itself." : "This page sends no mail by itself."}</p> : null}
        <p className="text-xs text-muted-foreground">
          {kind === "page" ? "A booking, a move and a cancel are told by the calendar's own invitation, not by a mail of this page." : "A picked time is told by the calendar's own invitation, sent on your press."}
        </p>
      </ModalBody>
      <DialogFooter confirmLabel="Done" onConfirm={onClose} closeOnConfirm />
    </Modal>
  );
}

/** One mail: what it is, when it goes, then its words (a subject where LifeOS fixes one). */
function Mail({ title, when, subject, body }: { title: string; when: string; subject?: string; body: string }) {
  return (
    <section className="flex flex-col gap-2">
      <div>
        <h3 className="text-[13px] leading-5 font-medium text-foreground">{title}</h3>
        <p className="text-xs text-muted-foreground">{when}</p>
      </div>
      <div className="rounded-lg bg-card px-3 py-2.5 text-[13px] leading-5">
        {subject ? <p className="font-medium text-foreground">{subject}</p> : null}
        <p className={subject ? "mt-1 text-muted-foreground" : "text-muted-foreground"}>{body}</p>
      </div>
    </section>
  );
}
