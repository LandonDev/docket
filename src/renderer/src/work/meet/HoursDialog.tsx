import { useState } from "react";
import { WEEKDAY_NAMES, type DayHours } from "@shared/work/meet";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { Plus, X } from "../../chrome/icons";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { TimeField } from "../../components/ui/time-field";
import { minutesOf, timeOf } from "./model";
import { hoursFault } from "./pageModel";

/**
 * Open hours (docs/agents/work-meet.md "The page maker"): a week from Monday, each day open or closed, an open day one
 * or more spans of From and To. The job's saved hours are saved to LifeOS by Save (`meet:saveHours`, his press, every
 * page that uses them takes them); a page's own come back to the maker and are saved with the page.
 */

const ORDER = [1, 2, 3, 4, 5, 6, 0];
const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const NINE_TO_FIVE = { from: 540, to: 1020 };

export function HoursDialog({ title, hours, onSave, onClose }: { title: string; hours: readonly DayHours[]; onSave: (hours: DayHours[]) => Promise<void> | void; onClose: () => void }) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={onClose} busy={pending} title={title} size="sm" data-meet-hours="">
      <Body hours={hours} onSave={onSave} onClose={onClose} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function Body({ hours, onSave, onClose, pending, setPending }: { hours: readonly DayHours[]; onSave: (hours: DayHours[]) => Promise<void> | void; onClose: () => void; pending: boolean; setPending: (p: boolean) => void }) {
  const close = useModalClose();
  const [week, setWeek] = useState<DayHours[]>(() => Array.from({ length: 7 }, (_, d) => (hours[d] ?? []).map((r) => ({ ...r }))));
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fault = hoursFault(week);
  const setDay = (d: number, day: DayHours): void => setWeek((w) => w.map((x, k) => (k === d ? day : x)));
  const save = (): void => {
    setTried(true);
    if (fault) return;
    setPending(true);
    setError(null);
    Promise.resolve(onSave(week)).then(
      () => {
        setPending(false);
        if (close) close(onClose);
        else onClose();
      },
      (err: unknown) => {
        setPending(false);
        setError(err instanceof Error && err.message ? err.message : "LifeOS did not save the hours");
      },
    );
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <ModalBody className="@container/hours gap-1">
        {ORDER.map((d) => {
          const day = week[d]!;
          const open = day.length > 0;
          return (
            // A day is one row while the dialog has room; in a narrow window its times take a row of their own under the
            // day and its switch, so no field cuts its time.
            <div key={d} data-hours-day={SHORT[d]} className="grid min-h-9 grid-cols-[3rem_minmax(0,1fr)] items-start gap-x-2 gap-y-1 py-0.5 @min-[24rem]/hours:grid-cols-[3rem_2.5rem_minmax(0,1fr)]">
              <span className="flex h-8 items-center text-[13px] text-foreground">{SHORT[d]}</span>
              <span className="flex h-8 items-center">
                <Switch aria-label={`Open on ${WEEKDAY_NAMES[d]}`} checked={open} onCheckedChange={(on) => setDay(d, on ? [{ ...NINE_TO_FIVE }] : [])} />
              </span>
              {open ? (
                <div className="col-span-2 flex min-w-0 flex-col gap-1.5 @min-[24rem]/hours:col-span-1">
                  {day.map((range, k) => (
                    <div key={k} className="flex min-w-0 items-center gap-1.5">
                      <TimeField required size="sm" aria-label={`${WEEKDAY_NAMES[d]} from`} value={timeOf(range.from)} onChange={(t) => setDay(d, day.map((r, j) => (j === k ? { ...r, from: minutesOf(t) } : r)))} className="w-24" />
                      <span className="text-xs text-muted-foreground">to</span>
                      <TimeField required size="sm" aria-label={`${WEEKDAY_NAMES[d]} to`} value={timeOf(range.to === 1440 ? 1439 : range.to)} onChange={(t) => setDay(d, day.map((r, j) => (j === k ? { ...r, to: minutesOf(t) } : r)))} className="w-24" />
                      {k === 0 ? (
                        <Tip label="Add hours this day">
                          <Button type="button" variant="ghost" size="icon-xs" aria-label={`Add hours on ${WEEKDAY_NAMES[d]}`} onClick={() => setDay(d, [...day, { from: Math.min(day.at(-1)!.to + 60, 1380), to: Math.min(day.at(-1)!.to + 120, 1440) }])}>
                            <Plus />
                          </Button>
                        </Tip>
                      ) : (
                        <Tip label="Remove these hours">
                          <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove these hours on ${WEEKDAY_NAMES[d]}`} className="text-muted-foreground" onClick={() => setDay(d, day.filter((_, j) => j !== k))}>
                            <X />
                          </Button>
                        </Tip>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <span className="col-span-2 flex h-8 items-center text-[13px] text-muted-foreground @min-[24rem]/hours:col-span-1">Closed</span>
              )}
            </div>
          );
        })}
        <div className="mt-2">
          <ErrorLine error={(tried && fault) || error} />
        </div>
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Save" pending={pending} />
    </form>
  );
}
