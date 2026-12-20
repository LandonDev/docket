import { useEffect, useMemo, useRef, useState } from "react";
import type { EstimateAnswer, SettingsAnswer } from "@shared/contract-modelTests";
import { seatKey, type Seat } from "@shared/modelTests";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { CheckRow, Field } from "../../../chrome/DialogField";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { Loaded } from "../../../components/bones";
import { ChoiceSelect } from "../../../components/choice-select";
import { clockTime } from "../../../lib/duration";
import { cn } from "../../../lib/cn";
import { refusalWords } from "../../../lib/settingsHome";
import { keepLineup, savedLineup, useOfferedSeats } from "./lineup";
import { ModelName } from "./parts";
import { ask, estimate, startRun } from "./store";

const AT_ONCE = ["1", "2", "3", "4", "5", "6"] as const;

/**
 * A run of the tests he picked: which models take them, how many at once,
 * and what it will take, read from the box before anything starts. Each
 * model's row says its attempts, its time where real work gives one, and
 * the room it has now.
 */
export function RunSheet({ taskIds, onClose, onStarted }: { taskIds: string[]; onClose: () => void; onStarted: () => void }) {
  const offered = useOfferedSeats();
  // His picks by seat; the lineup is the offered seats he picked, so his rules arriving late never seat a model he turned off.
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(savedLineup(offered).map(seatKey)));
  const lineup = useMemo(() => offered.filter((s) => picked.has(seatKey(s))), [offered, picked]);
  const pick = (seat: Seat, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(seatKey(seat));
    else next.delete(seatKey(seat));
    setPicked(next);
  };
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
      keepLineup(lineup);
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
          <div className="mt-1 flex flex-col">
            {offered.map((seat) => {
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
          </div>
        </div>
        <Field label="At once">
          <ChoiceSelect label="At once" className="w-24" value={atOnce} onChange={(n) => ((chose.current = true), setAtOnce(n))} options={AT_ONCE.map((n) => ({ value: n, label: n }))} />
        </Field>
        {lineup.length ? (
          <Loaded data={guess} sample={SAMPLE} label="Reading what the run will take">
            {(g) => <Estimate guess={g} atOnce={Number(atOnce)} />}
          </Loaded>
        ) : null}
      </ModalBody>
      <DialogFooter
        onCancel={onClose}
        note={error || (lineup.length < 2 ? "Pick two models or more." : undefined)}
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
