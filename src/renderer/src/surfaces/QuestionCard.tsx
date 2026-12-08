import { useEffect, useState, type ComponentProps } from "react";
import { registry, useHostHeld } from "../lib/connection";
import { answerElsewhere, useLinkMay } from "../lib/linkMayCore";
import { sessionStore } from "../lib/tcserver/store";
import type { QuestionMeta } from "../lib/session";
import { answer as answerQuestion } from "../lib/tcserver/commands";
import { cn } from "../lib/cn";
import { Collapsible, CollapsibleContent } from "../components/ui/collapsible";
import { QuestionCard as Card, type Question } from "../components/ui/question-card";
import { StatusMark } from "../components/ui/status";
import { loadToast } from "../components/ui/toaster";
import { NoticeLine } from "./transcript/NoticeLine";
import { registerToastSeat } from "../lib/toastAnchor";
import { plainLabel } from "@shared/questions";

/** The transcript's card frame, the held review's: full width, the lg radius
 *  and a 12px inset. The type is the card's own. */
export const CARD_SHAPE = "max-w-none rounded-lg p-3";

/** The question's frame: full width, a card that stands alone (12px corners,
 *  16px inset; the card's own). */
export const QUESTION_SHAPE = "max-w-none rounded-xl p-4";

/** A question arriving enters as a transcript row does: it fades in and rises
 *  4px over --dur-base (CSS @starting-style), and only fades under reduced motion. */
export const QUESTION_ENTER =
  "transition-[opacity,translate] duration-(--dur-base) ease-(--ease-out) starting:translate-y-1 starting:opacity-0 motion-reduce:duration-(--dur-fast) motion-reduce:starting:translate-y-0";

/** The free-text option a question offers unless it says otherwise. */
const OTHER = "Other";

/** Questions whose card has entered: a card enters once, never again when the
 *  transcript's window mounts its row a second time. */
const entered = new Set<string>();

/** The harness's questions in the card's shape: each header titles the card
 *  while its question is shown (the first's is the card's title), never a
 *  line under the prompt. */
export function cardQuestions(question: QuestionMeta): Question[] {
  return question.questions.map((spec) => ({
    prompt: spec.question,
    header: spec.header || undefined,
    multiSelect: spec.multiSelect,
    options: [
      ...spec.options.map((option) => ({ label: option.label, description: option.description })),
      ...(spec.allowFreeform !== false ? [{ label: OTHER, freeform: true }] : []),
    ],
  }));
}

/**
 * The model stopped to ask: the set of questions on the one question card
 * (components/ui/question-card.tsx), one at a time, the whole set going
 * back in one answer after the last (an option as its bare label, typed text
 * as typed). Skip dismisses it. Once answered, one line per question says
 * what was picked, an option without its "(Recommended)" mark. The answer lands on the click: the card folds closed on
 * `.collapsible-auto` and the lines open in its place before the host echoes
 * it; an answer the host never took opens the card again, picks kept, and
 * says so in a toast. A set answered before this mount is its lines alone.
 * A set he answered by sending a message into the thread (the host's rule:
 * a message into a thread that waits on a question answers it) is one line,
 * "Answered in your message": the message's own row holds the words.
 */
export function QuestionCard({
  question,
  onAnswer = (requestId, answers) => answerQuestion(question.sessionId, requestId, answers),
}: {
  question: QuestionMeta;
  onAnswer?: (requestId: string, answers: string[][] | null) => void | Promise<unknown>;
}) {
  const key = `${question.sessionId}:${question.requestId}`;
  const [liveAtMount] = useState(question.answers === undefined);
  const [enter] = useState(() => question.answers === undefined && !entered.has(key));
  const [sent, setSent] = useState<string[][] | null | undefined>(undefined);
  useEffect(() => {
    entered.add(key);
  }, [key]);

  const answers = question.answers !== undefined ? question.answers : sent;
  const done = answers !== undefined;
  if (!liveAtMount) return <AnsweredQuestions question={question} answers={answers ?? null} />;

  const send = (picked: string[][] | null) => {
    if (done) return;
    setSent(picked);
    void Promise.resolve(onAnswer(question.requestId, picked)).catch(() => {
      setSent(undefined);
      void loadToast().then((toast) => toast.error("Couldn't send the answer"));
    });
  };
  // The set's title, which a question's own header replaces while it shows: the first header, else
  // what it is, in the singular when it stands alone.
  const title = question.questions[0]?.header ?? (question.questions.length > 1 ? "Questions" : "Question");
  return (
    <>
      <Collapsible open={!done}>
        {/* Kept while the host has not taken the answer, so a refusal reopens it as it was. */}
        {/* Open, it seats the toast stack above itself: another thread's toast never covers Back, Skip and Next. */}
        <CollapsibleContent ref={done ? undefined : registerToastSeat} data-toast-seat={done ? undefined : ""} keepMounted={question.answers === undefined} className="collapsible-auto">
          <LiveCard
            sessionId={question.sessionId}
            className={cn(QUESTION_SHAPE, enter && QUESTION_ENTER)}
            icon={<StatusMark state="waiting" word={false} />}
            title={title}
            questions={cardQuestions(question)}
            onSubmitAnswers={send}
            onSkip={() => send(null)}
          />
        </CollapsibleContent>
      </Collapsible>
      <Collapsible open={done}>
        <CollapsibleContent className="collapsible-auto">
          <AnsweredQuestions question={question} answers={answers ?? null} />
        </CollapsibleContent>
      </Collapsible>
    </>
  );
}

/**
 * The card while it waits: its host's link and the key are read here alone, so an answered set subscribes to
 * nothing (D5). The host away holds the presses with its state; a key that may not answer gets who can in Skip's
 * and Continue's place, as the approval card does, with Back and Next kept for reading.
 */
function LiveCard({ sessionId, ...props }: { sessionId: string } & ComponentProps<typeof Card>) {
  const host = sessionStore.environmentOf(sessionId);
  const held = useHostHeld(host);
  const may = useLinkMay(host ?? "", "session.answer");
  return <Card {...props} held={may ? held : null} whoCan={may ? null : answerElsewhere(registry.environment(host ?? "")?.name ?? host ?? "")} />;
}

/** A question's label ends its phrase with ":" (a question keeps its "?"), so the run reads "Approach: Fast, Small", never "Approach, Fast, Small". */
function labelOf(label: string): string {
  return /[?:]$/.test(label) ? label : `${label}:`;
}

function AnsweredQuestions({ question, answers }: { question: QuestionMeta; answers: string[][] | null }) {
  if (answers === null) return <NoticeLine glyph={<StatusMark state="done" word={false} />} lead="Dismissed" />;
  // His message is the answer and its own row follows: one line for the set, never his words once a question. It names
  // what was asked, as an answered card does, since a card answered before it showed was never seen.
  if (question.via === "message") {
    const asked = question.questions.map((q) => q.header ?? q.question).join(", ");
    return <NoticeLine glyph={<StatusMark state="done" word={false} />} lead="Answered" details={["in your message:", asked]} />;
  }
  return (
    <>
      {question.questions.map((q, i) => (
        <NoticeLine
          key={i}
          glyph={<StatusMark state="done" word={false} />}
          lead="Answered"
          // An option reads without its mark; words he typed read as typed.
          details={[labelOf(q.header ?? q.question), answers[i]?.map((answer) => (q.options.some((option) => option.label === answer) ? plainLabel(answer) : answer)).join(", ") || "No answer"]}
        />
      ))}
    </>
  );
}
