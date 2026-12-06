import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type { SectorKey } from "@shared/work";
import { closesWords, pollAddress, publicAddress, type PollDoc } from "@shared/work/meet";
import { DialogFooter } from "../../chrome/ConfirmDialog";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { Check, Copy } from "../../chrome/icons";
import { Bone, Region } from "../../components/bones";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { SwapIcon } from "../../motion/IconSwap";
import { sayError } from "../canvas/frame";
import { QrCode } from "../icons";
import type { LifeosSession } from "../shell/lifeos";
import { draftMail, useMeetOrigin, usePoll } from "./data";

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

/** The mail to the people asked: his title as the subject, the address and the close day in the body, nothing a visitor wrote. */
export function inviteMail(doc: Pick<PollDoc, "title" | "invitees" | "closesAt" | "zone">, address: string, now = Date.now()): { to: string[]; subject: string; body: string } {
  const closes = doc.closesAt ? ` It closes ${closesWords(doc.closesAt, now, doc.zone)}.` : "";
  return {
    to: doc.invitees.map((p) => p.email),
    subject: doc.title,
    body: `When are you free for ${doc.title}? Mark the times that work for you:\n\n${address}\n\n${closes.trim()}`.trimEnd(),
  };
}

export function ShareDialog(props: ShareDialogProps) {
  return (
    <Modal onClose={props.onClose} title={props.path ? "The poll is open" : "Share"} size="sm" data-meet-share="">
      <Body {...props} />
    </Modal>
  );
}

function Body({ env, workspaceId, lifeos, poll, path, onClose }: ShareDialogProps) {
  const close = useModalClose();
  const origin = useMeetOrigin(env);
  const read = usePoll(lifeos, poll);
  const doc = read.status === "ready" ? read.value : null;
  const address = origin ? (path ? publicAddress(origin, path) : pollAddress(origin, doc?.publicId)) : null;
  const waiting = origin === undefined || (!path && read.status === "loading");
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = (): void => {
    if (!address) return;
    navigator.clipboard.writeText(address).then(
      () => setCopied(true),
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
              <div data-meet-address className="flex h-9 min-w-0 items-center gap-1 rounded-lg border border-input ps-3 pe-1">
                <span className="min-w-0 flex-1 truncate text-[13px] tabular-nums select-all">{address.replace(/^https?:\/\//, "")}</span>
                <Button variant="ghost" size="xs" onClick={copy}>
                  <SwapIcon swapped={copied} from={<Copy />} to={<Check />} />
                  {copied ? "Copied" : "Copy"}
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
            <p data-meet-no-origin className="text-[13px] leading-5 text-muted-foreground">
              The public address is not set up yet, so there is no link to share.
            </p>
          )}
        </Region>
        {address && doc && people > 0 ? (
          <div data-meet-mail className="flex min-w-0 items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] leading-5 text-foreground">{people === 1 ? `Mail ${doc.invitees[0]!.name}` : `Mail the ${people} people asked`}</p>
              <p className="text-xs text-muted-foreground">A draft in Mail, sent when you send it</p>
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

/** The address as a QR code, drawn here from the link alone, with Copy picture under it. */
function Qr({ link }: { link: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let on = true;
    // Black on white, the library's own: a scanner reads it in either theme.
    void QRCode.toDataURL(link, { margin: 1, width: 320 }).then(
      (url) => on && setSrc(url),
      () => on && sayError(null, "Couldn't draw the QR code"),
    );
    return () => {
      on = false;
    };
  }, [link]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async (): Promise<void> => {
    if (!src) return;
    try {
      const blob = await (await fetch(src)).blob();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopied(true);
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
