import { useEffect, useMemo, useRef, useState } from "react";
import type { EstimateAnswer, SettingsAnswer } from "@shared/contract-modelTests";
import { FENCE_PROVIDERS_LINE, fenceProblem, seatKey, type Seat } from "@shared/modelTests";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { CheckRow, Field } from "../../../chrome/DialogField";
import { Button } from "../../../components/ui/button";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { Loaded } from "../../../components/bones";
import { ChoiceSelect } from "../../../components/choice-select";
import { clockTime } from "../../../lib/duration";
import { cn } from "../../../lib/cn";
import { refusalWords } from "../../../lib/settingsHome";
import { FailLine } from "../../../surfaces/FailLine";
import { keepLineup, seatsFor, useOfferedSeats, usePicks } from "./lineup";
import { ModelName } from "./parts";
import { ask, estimate, startRun } from "./store";

const AT_ONCE = ["1", "2", "3", "4", "5", "6"] as const;

/** What the Models list looks like while his rules and the catalog are read: its bones are drawn from these. */
const SAMPLE_SEATS: Seat[] = [
  { provider: "claude", model: "claude-fable-5-2", reasoning: "high" },
  { provider: "claude", model: "claude-opus-5-5", reasoning: "high" },
  { provider: "codex", model: "gpt-6.3-astra", reasoning: "high" },
];

/** Why a run with fenced tests in it seats fewer models: which test is fenced, said once. */
export function fencedRunLine(titles: readonly string[]): string {
  if (titles.length === 1) return `\u201c${titles[0]}\u201d is fenced, so this run takes Claude Code and Codex alone.`;
  return titles.length ? `${titles.length} of these tests are fenced, so this run takes Claude Code and Codex alone.` : FENCE_PROVIDERS_LINE;
}

/**
 * A run of the tests he picked: which models take them, how many at once,
 * and what it will take, read from the box before anything starts. Each
 * model's row says its attempts, its time where real work gives one, and
 * the room it has now. With a fenced test among them (`fenced`) the run
 * seats only the models a fence holds, and one line says which test is fenced.
 */

export function RunSheet({ taskIds, fenced = false, fencedTitles = [], onClose, onStarted }: { taskIds: string[]; fenced?: boolean; /** The fenced tests among them, by title. */ fencedTitles?: readonly string[]; onClose: () => void; onStarted: () => void }) {
  const offer = useOfferedSeats();
  const offered = useMemo(() => offer.seats ?? [], [offer.seats]);
  const { lineup, picks, pick } = usePicks(offered, fenced);
  /** A model he could seat is left out for the fence. */
  const leavesOut = fenceProblem({ fenced, lineup: undefined }, offered) !== null;
  const [atOnce, setAtOnce] = useState("3");
  /** His saved default for attempts at once, until he picks another here. */
  const chose = useRef(false);
  useEffect(() => {
    let live = true;
    ask<SettingsAnswer>("tests.settings.get").then(
      ({ settings }) => live && !chose.current && setAtOnce(String(Math.min(6, settings.atOnce))),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  const [guess, setGuess] = useState<EstimateAnswer | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const keys = lineup.map(seatKey).join(",");
  useEffect(() => {
    if (lineup.length === 0) return setGuess(null);
    let live = true;
    setGuess(null);
    estimate(taskIds, lineup).then(
      (answer) => live && setGuess(answer),
      () => live && setGuess(null),
    );
    return () => {
      live = false;
    };
  }, [keys]);

  async function start() {
    setPending(true);
    setError("");
    try {
      keepLineup(picks, offered);
      await startRun(taskIds, lineup, Number(atOnce));
      onStarted();
      onClose();
    } catch (err) {
      setError(refusalWords(err) || "The run could not start.");
      setPending(false);
    }
  }

  const tests = taskIds.length === 1 ? "1 test" : `${taskIds.length} tests`;
  return (
    <Modal title={`Run ${tests}`} size="md" busy={pending} onClose={onClose}>
      <ModalBody>
        <div className="flex flex-col">
          <span className="text-xs font-medium text-muted-foreground">Models</span>
          <Loaded
            data={offer.seats}
            sample={SAMPLE_SEATS}
            label="Loading the models"
            failed={
              offer.failed ? (
                <div className="mt-1 flex min-h-7 items-center gap-3">
                  <span className="text-muted-foreground">The models could not be read.</span>
                  <Button variant="ghost" size="sm" onClick={offer.retry}>
                    Retry
                  </Button>
                </div>
              ) : null
            }
          >
            {(seats) => (
              <div className="mt-1 flex flex-col">
                {seatsFor(seats, fenced).map((seat) => {
                  const on = lineup.some((s) => seatKey(s) === seatKey(seat));
                  const row = guess?.seats.find((s) => seatKey(s.seat) === seatKey(seat));
                  return (
                    <div key={seatKey(seat)} className="grid min-h-7 grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                      <CheckRow
                        checked={on}
                        onCheckedChange={(next) => pick(seat, next)}
                        label={<ModelName provider={seat.provider} model={seat.model} />}
                      />
                      {on && row ? <span className={cn("py-1 text-xs leading-5 tabular-nums", row.room.limited ? "text-warning" : "text-muted-foreground")}>{roomWords(row.room)}</span> : null}
                    </div>
                  );
                })}
                {seats.length === 0 ? <p className="m-0 text-xs text-muted-foreground">No model is turned on in Settings</p> : null}
              </div>
            )}
          </Loaded>
          {leavesOut ? <p className="m-0 mt-1 text-xs text-muted-foreground text-pretty">{fencedRunLine(fencedTitles)}</p> : null}
        </div>
        <Field label="At once">
          <ChoiceSelect label="At once" className="w-24" value={atOnce} onChange={(n) => ((chose.current = true), setAtOnce(n))} options={AT_ONCE.map((n) => ({ value: n, label: n }))} />
        </Field>
        {lineup.length ? (
          <Loaded data={guess} sample={SAMPLE} label="Reading what the run will take">
            {(g) => <Estimate guess={g} atOnce={Number(atOnce)} />}
          </Loaded>
        ) : null}
        {/* Read whole: a refusal is a sentence, and the footer's note is one cut line. */}
        {error ? <FailLine words={error} className="text-pretty" /> : null}
      </ModalBody>
      <DialogFooter
        onCancel={onClose}
        note={(lineup.length < 2 ? "Pick two models or more." : undefined)}
        confirmLabel="Start"
        pending={pending}
        disabled={lineup.length < 2}
        onConfirm={() => void start()}
      />
    </Modal>
  );
}

function roomWords(room: EstimateAnswer["seats"][number]["room"]): string {
  if (room.limited) return room.opensAt ? `Out of room until ${clockTime(room.opensAt)}` : "Out of room";
  return room.left === null ? "" : `${Math.round(room.left * 100)}% left`;
}

function Estimate({ guess, atOnce }: { guess: EstimateAnswer; atOnce: number }) {
  // Worked minutes of the seats that have history, over the attempts this sheet lets run at once.
  const known = guess.seats.filter((s) => s.minutes !== null);
  const minutes = known.length ? Math.round(known.reduce((n, s) => n + s.minutes!, 0) / Math.max(1, Math.min(atOnce, guess.attempts))) : null;
  const time = minutes === null ? "No history to tell how long" : `About ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ""}`}`;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[13px] leading-5">
        {guess.attempts} attempts, {time.charAt(0).toLowerCase() + time.slice(1)}
      </span>
      {guess.noHistory && minutes !== null ? (
        <span className="text-xs text-muted-foreground">{guess.noHistory} of them have no history and are left out of the time.</span>
      ) : null}
    </div>
  );
}

const SAMPLE: EstimateAnswer = { attempts: 6, seats: [], minutes: 40, noHistory: 0, diskBytes: null };
