import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { addDate, WEEKDAY_NAMES } from "@shared/work/meet";
import { ChevronLeft, ChevronRight } from "../../chrome/icons";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { dayName, monthWeeks, monthWords, shiftMonth } from "./model";

/**
 * The days a poll offers, picked the way the visitor will paint them: a press sets one, a drag across sets (or
 * clears) every day it crosses, the first day deciding which. One tab stop; the arrows move, Space or Enter sets.
 * Nothing moves under the pointer: a day fills at once. A pointer paints on its way down; a key's or a screen
 * reader's press is a click with no pointer (`detail` 0), which sets the one day.
 */

const LETTERS = ["S", "M", "T", "W", "T", "F", "S"] as const;
/** A weekly poll's day presses stand alone, with no dates under them: two letters tell Tuesday from Thursday. */
const SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
const DAY =
  "relative grid size-8 place-items-center rounded-full text-[13px] tabular-nums select-none disabled:text-faint-foreground aria-pressed:bg-primary aria-pressed:font-medium aria-pressed:text-primary-foreground";
const IDLE = "text-foreground enabled:hover:bg-muted";

/** A drag's paint: the first key's new state, laid on every key the pointer crosses. */
function usePaint(isOn: (key: string) => boolean, set: (key: string, on: boolean) => void) {
  const paint = useRef<boolean | null>(null);
  const keyAt = (e: PointerEvent<HTMLElement>): string | null => {
    const el = (e.target as HTMLElement).ownerDocument.elementFromPoint?.(e.clientX, e.clientY) ?? (e.target as HTMLElement);
    const button = (el as HTMLElement | null)?.closest<HTMLButtonElement>("[data-paint]");
    return button && !button.disabled && e.currentTarget.contains(button) ? button.dataset.paint! : null;
  };
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0 || paint.current !== null) return;
      const key = keyAt(e);
      if (!key) return;
      e.preventDefault();
      paint.current = !isOn(key);
      set(key, paint.current);
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      if (paint.current === null) return;
      const key = keyAt(e);
      if (key && isOn(key) !== paint.current) set(key, paint.current);
    },
    onPointerUp() {
      paint.current = null;
    },
    onPointerCancel() {
      paint.current = null;
    },
  };
}

/** The month he drags across: `value` the dates picked, `today` the first that may be. */
export function MonthPicker({ value, onChange, today, invalid, describedBy }: { value: readonly string[]; onChange: (dates: string[]) => void; today: string; invalid?: boolean; describedBy?: string }) {
  const [month, setMonth] = useState(() => (value.length ? [...value].sort()[0]! : today).slice(0, 7));
  const [focus, setFocus] = useState<string>(() => [...value].sort().find((d) => d >= today) ?? today);
  const grid = useRef<HTMLDivElement>(null);
  const chosen = new Set(value);
  // The days as the last change left them: a drag lays several before the next render reads them back.
  const latest = useRef(chosen);
  useLayoutEffect(() => {
    latest.current = new Set(value);
  }, [value]);
  const set = (date: string, on: boolean): void => {
    const next = new Set(latest.current);
    if (on) next.add(date);
    else next.delete(date);
    latest.current = next;
    onChange([...next].sort());
  };
  const paint = usePaint((d) => latest.current.has(d), set);
  const weeks = monthWeeks(month);
  // Back as far as today's month, or a past day still chosen (a copy of an old poll), so it can be cleared.
  const earliest = [today, ...value].sort()[0]!.slice(0, 7);
  const moveTo = (date: string): void => {
    if (date < today && !latest.current.has(date)) return;
    setFocus(date);
    if (date.slice(0, 7) !== month) setMonth(date.slice(0, 7));
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-paint="${date}"]`)?.focus());
  };
  const keys = (e: KeyboardEvent<HTMLElement>): void => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step !== undefined) {
      e.preventDefault();
      moveTo(addDate(focus, step));
    }
  };
  // The tab stop: the focused day while it is in view, else the month's first day that may be picked.
  const inMonth = focus.slice(0, 7) === month && focus >= today;
  const stop = inMonth ? focus : (weeks.flat().find((d): d is string => !!d && (d >= today || chosen.has(d))) ?? "");
  return (
    <div data-month-picker className="flex flex-col gap-2">
      <div className="flex h-6 items-center">
        <span aria-live="polite" className="flex-1 text-[13px] font-medium text-foreground">
          {monthWords(month)}
        </span>
        <Tip label="Earlier month">
          <Button variant="ghost" size="icon-xs" aria-label="Earlier month" disabled={month <= earliest} onClick={() => setMonth(shiftMonth(month, -1))}>
            <ChevronLeft />
          </Button>
        </Tip>
        <Tip label="Later month">
          <Button variant="ghost" size="icon-xs" aria-label="Later month" onClick={() => setMonth(shiftMonth(month, 1))}>
            <ChevronRight />
          </Button>
        </Tip>
      </div>
      <div
        ref={grid}
        role="group"
        aria-label="Days offered"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onKeyDown={keys}
        {...paint}
        className="grid touch-none grid-cols-7 justify-items-center gap-y-0.5"
      >
        {LETTERS.map((letter, i) => (
          <span key={i} aria-hidden className="pb-1 text-xs leading-4 text-muted-foreground">
            {letter}
          </span>
        ))}
        {weeks.flat().map((date, i) =>
          date ? (
            <button
              key={date}
              type="button"
              data-paint={date}
              aria-pressed={chosen.has(date)}
              aria-label={dayName(date)}
              aria-current={date === today ? "date" : undefined}
              // A day gone by is never offered, but one still chosen can be cleared.
              disabled={date < today && !chosen.has(date)}
              tabIndex={date === stop ? 0 : -1}
              onFocus={() => setFocus(date)}
              // A pointer's press painted on its way down; a key's (or a reader's) press is a click with no pointer.
              onClick={(e) => e.detail === 0 && set(date, !latest.current.has(date))}
              className={cn(DAY, !chosen.has(date) && IDLE, date === today && !chosen.has(date) && "font-semibold")}
            >
              {Number(date.slice(8))}
            </button>
          ) : (
            <span key={`gap${i}`} aria-hidden className="size-8" />
          ),
        )}
      </div>
    </div>
  );
}

/** The days of the week a weekly poll offers, painted the same way. */
export function WeekdayPicker({ value, onChange, invalid, describedBy }: { value: readonly number[]; onChange: (days: number[]) => void; invalid?: boolean; describedBy?: string }) {
  const latest = useRef(new Set(value));
  useLayoutEffect(() => {
    latest.current = new Set(value);
  }, [value]);
  const set = (key: string, on: boolean): void => {
    const next = new Set(latest.current);
    if (on) next.add(Number(key));
    else next.delete(Number(key));
    latest.current = next;
    onChange([...next].sort((a, b) => a - b));
  };
  const paint = usePaint((k) => latest.current.has(Number(k)), set);
  return (
    <div role="group" aria-label="Days of the week offered" aria-invalid={invalid || undefined} aria-describedby={describedBy} {...paint} className="grid touch-none grid-cols-7 justify-items-center">
      {SHORT.map((letter, day) => (
        <button
          key={day}
          type="button"
          data-paint={String(day)}
          aria-pressed={value.includes(day)}
          aria-label={WEEKDAY_NAMES[day]}
          onClick={(e) => e.detail === 0 && set(String(day), !latest.current.has(day))}
          className={cn(DAY, !value.includes(day) && IDLE)}
        >
          {letter}
        </button>
      ))}
    </div>
  );
}
