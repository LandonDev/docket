// The words under a steered bubble, with what an unread steer waits for (rides talkChunk).
import { useMemo } from "react";
import type { SteerStamp } from "../../lib/session";
import { steerWord } from "../../lib/steerWords";
import { useSession } from "../../lib/tcserver/store";
import { useClock } from "../../lib/turnClock";
import { MorphText } from "../../motion/MorphText";
import { useTranscriptSession } from "../transcriptSession";
import { steerWaitOf, steerWaitWords } from "./steerWait";
import { spanWords } from "./thinking";

/**
 * A steer's word, and while it stands at `sent` what it is behind: the open
 * card he must answer first, or the call in flight with how long that call
 * has run ("Reads this after the gate 4m 12s"), the time 4px after the words
 * and tabular, counted from the call's start and never toward an end. With
 * nothing in flight it is Sent alone. The words morph in one element through
 * every state; the seconds tick beside them and morph nothing.
 */
export function SteerWords({ stamp }: { stamp: SteerStamp }) {
  const sessionId = useTranscriptSession();
  const sent = stamp.state === "sent";
  // Only an unread steer reads the thread: a settled one hears no delta.
  const blocks = useSession(sent ? sessionId : null)?.blocks;
  const wait = useMemo(() => (sent && blocks ? steerWaitOf(blocks) : null), [sent, blocks]);
  const word = wait ? steerWaitWords(wait) : steerWord(stamp);
  const since = wait && wait.on !== "card" ? wait.since : undefined;
  const now = useClock(since !== undefined);
  return (
    <>
      <MorphText state={word}>{word}</MorphText>
      {since !== undefined && now > 0 ? (
        <span data-steer-clock className="shrink-0 tabular-nums">
          {spanWords(now - since)}
        </span>
      ) : null}
    </>
  );
}
