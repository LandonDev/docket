import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { seatKey, type Seat } from "@shared/modelTests";
import { keepLineup, savedLineup, usePicks } from "./lineup";

const opus: Seat = { provider: "claude", model: "claude-opus-5-5", reasoning: "high" };
const astra: Seat = { provider: "codex", model: "gpt-6.3-astra", reasoning: "high" };
const neon: Seat = { provider: "antigravity", model: "gemini-4-neon", reasoning: "high" };
const offered = [opus, astra, neon];

beforeEach(() => localStorage.clear());

it("a fenced run seats what the fence holds and keeps his other picks for next time", () => {
  keepLineup(offered);
  const { result } = renderHook(() => usePicks(offered, true));
  // The fenced test runs on the two fenced harnesses alone.
  expect(result.current.lineup.map(seatKey)).toEqual([opus, astra].map(seatKey));
  // What is kept when the run starts is every model he ticked, so the next open test still has Gemini ticked.
  expect(result.current.picks.map(seatKey)).toEqual(offered.map(seatKey));
  keepLineup(result.current.picks);
  expect(savedLineup(offered).map(seatKey)).toEqual(offered.map(seatKey));
});
