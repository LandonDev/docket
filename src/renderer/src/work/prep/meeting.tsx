import { useEffect, useState, type ReactNode } from "react";
import { type EventMeeting, joinLabel, placeWords } from "work-kit/views";
import { Check, Copy } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { Tip } from "../../components/tip";
import { loadToast } from "../../components/ui/toaster";
import { openUrl } from "../../lib/native";
import { useLifeosQuery, type LifeosSession } from "../shell/lifeos";

/**
 * The booking or poll's pick that made a meeting, as LifeOS's `meet:ofEvent` reads it for his own screens: who booked,
 * the link and where. Read only for an event meet made (`PrepPage.meet`); extra to the page, so a read that has not
 * answered or failed leaves the page as it was.
 */
export function MeetingRead({ lifeos, eventId, children }: { lifeos: LifeosSession; eventId: string; children: (meeting: EventMeeting | undefined) => ReactNode }) {
  const read = useLifeosQuery<EventMeeting | null>(lifeos, "meet:ofEvent", { eventId });
  return children(read.status === "ready" ? (read.value ?? undefined) : undefined);
}

/**
 * Under the page's time line: the meeting's Join, named for its kind, with Copy link beside it; else where the call is,
 * in the booking sheet's words ("The link will follow", "A phone call: you call them" and their number). A meeting in
 * a room says nothing here: the time line already names the place.
 */
export function MeetingJoin({ meeting }: { meeting: EventMeeting }) {
  const { join, place } = meeting;
  if (join)
    return (
      <div data-prep-join className="mt-3 flex items-center gap-1">
        <Button variant="secondary" size="sm" onClick={() => void openUrl(join)}>
          {joinLabel(meeting.joinKind)}
        </Button>
        <CopyLink url={join} />
      </div>
    );
  if (place.kind === "video" || place.kind === "phone")
    return (
      <p data-prep-join className="text-xs text-muted-foreground select-text">
        {placeWords(meeting)}
        {place.kind === "phone" && meeting.phone ? <span className="tabular-nums">, {meeting.phone}</span> : null}
      </p>
    );
  return null;
}

/** Copy link, answered by a check for 1.5 s, as a form's live link is. */
function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = (): void =>
    void navigator.clipboard.writeText(url).then(
      () => setCopied(true),
      () => void loadToast().then((toast) => toast.error("Couldn't copy the link")),
    );
  return (
    <Tip label={copied ? "Copied" : "Copy link"}>
      <Button variant="ghost" size="icon-sm" aria-label={copied ? "Copied" : "Copy link"} onClick={copy} className="text-muted-foreground">
        {copied ? <Check /> : <Copy />}
      </Button>
    </Tip>
  );
}
