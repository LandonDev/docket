import { etaWords } from "@shared/etaWords";

/**
 * "Done about 9:40 AM", the time in medium weight: when a batch or a thread
 * is expected done, wherever a line says it among its own facts (the
 * board's head, a master's row on the Masters page, a thread's own strip).
 * The host's instant on this device's 12-hour clock (etaWords.ts).
 */
export function FinishWords({ at, now }: { at: number; now: number }) {
  const [about, ...time] = etaWords(at, now).split(" ");
  return (
    <>
      Done {about} <span className="font-medium">{time.join(" ")}</span>
    </>
  );
}
