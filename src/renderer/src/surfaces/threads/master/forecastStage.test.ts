import { afterEach, describe, expect, it, vi } from "vitest";
import { ForecastStage } from "./forecastStage";

describe("one forecast drawn as one (the council, round 8)", () => {
  afterEach(() => void vi.useRealTimers());
  const stage = (wait?: number) => {
    const drawn: string[] = [];
    return { drawn, s: new ForecastStage<string>((id, digest) => void drawn.push(`${id}=${digest}`), wait) };
  };

  it("holds a row that left with a forecast until that forecast's head arrives: a row never says 10:00 under a head saying 9:15", () => {
    const { drawn, s } = stage();
    // The host moved the last row and the head from 9:15 to 10:00. The row's frame lands a receive turn first.
    s.row("a", "10:00", 4);
    expect(drawn).toEqual([]);
    // The head's frame: the row is applied in the same turn, just before the caller sets the head.
    s.arrived(4);
    expect(drawn).toEqual(["a=10:00"]);
    // A row of a forecast whose head is already here is applied at once; so is one with no number (a task ticked).
    s.row("a", "10:05", 4);
    s.row("b", "ticked");
    expect(drawn).toEqual(["a=10:00", "a=10:05", "b=ticked"]);
  });

  it("applies a newer word on a row over one that still waits, and never the waiting one after it", () => {
    const { drawn, s } = stage();
    s.row("a", "10:00", 5);
    s.row("a", "asks him");
    s.arrived(5);
    expect(drawn).toEqual(["a=asks him"]);
  });

  it("releases rows by their own number: a later forecast's rows wait for its own head", () => {
    const { drawn, s } = stage();
    s.row("a", "10:00", 2);
    s.row("b", "10:30", 3);
    s.arrived(2);
    expect(drawn).toEqual(["a=10:00"]);
    s.arrived(3);
    expect(drawn).toEqual(["a=10:00", "b=10:30"]);
  });

  it("does not wait past a second for a head that never comes, and starts over with a new session of the link", () => {
    vi.useFakeTimers();
    const { drawn, s } = stage(1_000);
    s.row("a", "10:00", 9);
    vi.advanceTimersByTime(999);
    expect(drawn).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(drawn).toEqual(["a=10:00"]);
    // The host started again and counts from one: a row numbered 1 waits for head 1, though head 9 was seen before.
    s.arrived(9);
    s.reset();
    s.row("b", "9:40", 1);
    expect(drawn).toEqual(["a=10:00"]);
    s.arrived(1);
    expect(drawn).toEqual(["a=10:00", "b=9:40"]);
    // A head with no number (a host that sends none) releases nothing and holds nothing back.
    s.row("c", "9:50");
    s.arrived();
    expect(drawn).toEqual(["a=10:00", "b=9:40", "c=9:50"]);
  });
});
