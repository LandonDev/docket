import { useState } from "react";
import type { CodeCardInput } from "@server/shared/computer/codeCard";
import { CODE_MAX } from "@server/shared/computer/codeCard";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { Field } from "../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { Bone, Region } from "../../components/bones";
import { Input } from "../../components/ui/input";
import { refusalWords } from "../../lib/settingsHome";
import { PictureReadFailed, useShotMedia, type ShotMedia } from "./ComputerShotRow";

type Props = {
  /** The picture's host: the computer the window is on. */
  host: string;
  /** Sends his code to the one waiter that types it (`computer.code`, a bridge card's `macBridge.code`): `{ taken }`. */
  give: (code: string) => Promise<unknown>;
  ask: CodeCardInput;
  /** The host took the code: the card may say so. */
  onGiven: () => void;
  onClose: () => void;
  /** What the picture's host already said (a fixture's still picture); else fs.media asks. */
  media?: ShotMedia;
};

/** The picture's height in the dialog: the sign-in screen recognisable, the field below it in view. */
const PICTURE_MAX = 240;

/** `text field "Code"` → `Code`; a field with no name is the code's own field. */
export function codeFieldLabel(field: string): string {
  return /"(.+)"$/.exec(field)?.[1] ?? "Code";
}

/** The dialog's subtitle: the site in the app, or the app alone when the site is its name. */
export function codeAskWhere(ask: Pick<CodeCardInput, "app" | "site">): string {
  return ask.site && ask.site !== ask.app ? `${ask.site} in ${ask.app}` : ask.app;
}

/**
 * A code card's Enter code…: the window as it was when the thread asked, and one field for the one-time code, sent
 * straight to the host that types it into the field (`computer.code` for a thread's own computer, `macBridge.code`
 * for a box thread's card on this Mac). The code lives in this dialog's state alone: it never reaches the thread,
 * the card's answer or a log.
 */
export function CodeAskDialog(props: Props) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={props.onClose} title="Enter the code" description={codeAskWhere(props.ask)} size="sm" busy={pending}>
      <CodeAskForm {...props} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function CodeAskForm({ host, give, ask, onGiven, onClose, media, pending, setPending }: Props & { pending: boolean; setPending: (pending: boolean) => void }) {
  const close = useModalClose();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const send = () => {
    const value = code.trim();
    if (!value || pending) return;
    setError(null);
    setPending(true);
    give(value).then(
      (answer) => {
        setPending(false);
        if (!(answer as { taken?: boolean } | null)?.taken) {
          setError("This card is no longer waiting");
          return;
        }
        onGiven();
        if (close) close(onClose);
        else onClose();
      },
      (err: unknown) => {
        setPending(false);
        setError(refusalWords(err) || "The code was not sent");
      },
    );
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <ModalBody>
        {ask.picture ? <Picture host={host} picture={ask.picture} known={media} /> : null}
        <Field label={codeFieldLabel(ask.field)}>
          <Input
            autoFocus
            autoComplete="one-time-code"
            spellCheck={false}
            maxLength={CODE_MAX}
            value={code}
            readOnly={pending}
            onChange={(e) => {
              setCode(e.target.value);
              if (error) setError(null);
            }}
          />
        </Field>
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Enter" pending={pending} disabled={!code.trim()} />
    </form>
  );
}

/** The window as the thread saw it, read from the thread's own host; nothing where it is gone. */
function Picture({ host, picture, known }: { host: string; picture: NonNullable<CodeCardInput["picture"]>; known?: ShotMedia }) {
  const media = useShotMedia(host, picture.path, known);
  if (media.status === "missing") return null;
  // The read did not answer: the picture is not known to be gone, so its place says so and offers the read again.
  if (media.status === "failed") return <PictureReadFailed retry={media.retry} retrying={media.retrying} />;
  const aspect = picture.width / picture.height;
  return (
    <div className="relative w-full min-w-0 self-center" style={{ aspectRatio: `${picture.width} / ${picture.height}`, maxWidth: `${Math.round(PICTURE_MAX * aspect)}px` }}>
      <Region loading={media.status !== "ready"} label="" bones={<Bone className="size-full rounded-lg" />} className="absolute inset-0">
        {media.status === "ready" ? (
          <img src={media.url} alt="" draggable={false} className="block size-full rounded-lg object-contain outline outline-1 -outline-offset-1 outline-image-outline" />
        ) : null}
      </Region>
    </div>
  );
}
