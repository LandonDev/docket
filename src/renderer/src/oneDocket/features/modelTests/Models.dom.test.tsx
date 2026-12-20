// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CATALOG } from "@shared/catalog";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { cancelConfirms, headConfirm } from "../../../chrome/confirmQueue";
import { directory } from "../pages/directory";
import { onModelTestsDoor } from "./door";
import { fixtureHost, type Moment } from "./fixtures";
import { ModelsView, type View } from "./Models";
import { PREVIEW_IDENTITY } from "./Models.preview";
import { answerWith, useModelTests } from "./store";

afterEach(() => {
  cleanup();
  answerWith(null);
});

function Live({ view }: { view?: View }) {
  const data = useModelTests();
  return <ModelsView data={data} identity={PREVIEW_IDENTITY} close={() => {}} initial={view} />;
}

function open(moment: Moment, view?: View) {
  const host = fixtureHost(moment);
  const calls = vi.fn(host);
  answerWith(calls);
  render(
    <TooltipProvider>
      <Live view={view} />
    </TooltipProvider>,
  );
  return calls;
}

/** Every name a model goes by: the catalog's ids and labels, and their short forms. */
const MODEL_NAMES = Object.values(CATALOG)
  .flatMap((p) => p.models.flatMap((m) => [m.id, m.label, m.label.replace(/^Claude\s+/, "")]))
  // "auto" is a picker's word, not a model's name.
  .filter((name) => name.length > 4);

it("draws an empty suite as one line and one verb", async () => {
  open("empty");
  expect(await screen.findByText("No tests yet")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "New test…" })).toHaveLength(1);
});

it("lists twelve tests to judge and names no model, time or token count before Reveal", async () => {
  open("twelve");
  const grid = await screen.findByRole("grid", { name: "Tests to judge" });
  await waitFor(() => expect(within(grid).getAllByRole("row")).toHaveLength(13));
  await screen.findByText(/The pricing page now leads/);
  // Everything a reader or a script could read: the words and every attribute but the classes and styles.
  const attributes = Array.from(document.body.querySelectorAll("*")).flatMap((el) =>
    Array.from(el.attributes)
      .filter((a) => a.name !== "class" && a.name !== "style")
      .map((a) => a.value),
  );
  const page = [document.body.textContent ?? "", ...attributes].join("\n");
  for (const name of MODEL_NAMES) expect(page, name).not.toContain(name);
  expect(document.body.textContent).not.toMatch(/\d+ min\b|tokens/);
});

it("ranks with the number keys, ties two letters, and keeps each press", async () => {
  const calls = open("twelve");
  const grid = await screen.findByRole("grid", { name: "Tests to judge" });
  const cell = await within(grid).findByRole("gridcell", { name: /Plan the ticketing move, result A/ });
  act(() => cell.focus());
  fireEvent.click(cell);
  await waitFor(() => expect(within(grid).getByRole("gridcell", { name: /Plan the ticketing move, result A/ }).tabIndex).toBe(0));
  fireEvent.keyDown(document.activeElement ?? grid, { key: "1" });
  await waitFor(() => expect(calls).toHaveBeenCalledWith("tests.judge.set", expect.objectContaining({ taskId: "tickets", judgment: expect.objectContaining({ ranks: { A: 1 } }) })));
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  fireEvent.keyDown(grid, { key: "1" });
  await waitFor(() => expect(calls).toHaveBeenCalledWith("tests.judge.set", expect.objectContaining({ judgment: expect.objectContaining({ ranks: { A: 1, B: 1 } }) })));
  expect(within(grid).getByRole("gridcell", { name: /Plan the ticketing move, result B, ranked 1/ })).toBeTruthy();
  fireEvent.keyDown(grid, { key: "ArrowRight" });
  fireEvent.keyDown(grid, { key: "x" });
  await waitFor(() => expect(within(grid).getByRole("gridcell", { name: /Plan the ticketing move, result C, unusable/ })).toBeTruthy());
});

it("says which result did not finish, still without its model", async () => {
  open("failed");
  const grid = await screen.findByRole("grid", { name: "Tests to judge" });
  expect(await within(grid).findByRole("gridcell", { name: /Review the checkout change, result B, did not finish/ })).toBeTruthy();
});

it("holds Reveal until every result is ranked or set aside, then names who made what", async () => {
  const calls = open("twelve");
  const grid = await screen.findByRole("grid", { name: "Tests to judge" });
  await screen.findByText(/The pricing page now leads/);
  const reveal = screen.getByRole("button", { name: "Reveal" }) as HTMLButtonElement;
  expect(reveal.disabled).toBe(true);
  // Pricing has A 2nd and C 1st: B and D are left.
  fireEvent.click(within(grid).getByRole("gridcell", { name: /Pricing page for the seed shop, result B/ }));
  fireEvent.keyDown(grid, { key: "3" });
  fireEvent.click(within(grid).getByRole("gridcell", { name: /Pricing page for the seed shop, result D/ }));
  fireEvent.keyDown(grid, { key: "x" });
  await waitFor(() => expect((screen.getByRole("button", { name: "Reveal" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
  await waitFor(() => expect(calls).toHaveBeenCalledWith("tests.reveal", { runId: "run1", taskId: "pricing" }));
  expect(await screen.findByText("GPT-6.3 Astra")).toBeTruthy();
  expect(screen.getByText("22 min")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Next test" })).toBeTruthy();
});

it("shows a run by test and by model, never a test and a model on one row", async () => {
  open("running", "running");
  const tests = await screen.findByRole("heading", { name: "Tests" });
  await screen.findByText("Compare three map libraries");
  const rows = Array.from(document.querySelectorAll("section .grid"));
  expect(rows.length).toBeGreaterThan(12);
  const titles = ["Pricing page for the seed shop", "Compare three map libraries"];
  for (const row of rows) {
    const text = row.textContent ?? "";
    const named = MODEL_NAMES.some((name) => text.includes(name));
    expect(named && titles.some((t) => text.includes(t)), text).toBe(false);
  }
  expect(tests).toBeTruthy();
});

it("goes back and says so when a save fails, and keeps the press on Retry", async () => {
  const host = fixtureHost("twelve");
  let refuse = true;
  const calls = vi.fn((method: string, params: Record<string, unknown>) => (method === "tests.judge.set" && refuse ? Promise.reject(new Error("refused: the box is out of reach")) : host(method, params)));
  answerWith(calls);
  render(
    <TooltipProvider>
      <Live />
    </TooltipProvider>,
  );
  const grid = await screen.findByRole("grid", { name: "Tests to judge" });
  fireEvent.click(await within(grid).findByRole("gridcell", { name: /Plan the ticketing move, result A, not ranked/ }));
  await screen.findByRole("group", { name: "Rank A" });
  fireEvent.keyDown(grid, { key: "2" });
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Not saved");
  expect(alert.textContent).toContain("The box is out of reach");
  expect(within(grid).getByRole("gridcell", { name: /Plan the ticketing move, result A, not ranked/ })).toBeTruthy();
  refuse = false;
  fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(within(grid).getByRole("gridcell", { name: /Plan the ticketing move, result A, ranked 2/ })).toBeTruthy());
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("keeps a run of one test blind: its failure is in the count, and its models carry no counts", async () => {
  open("onetest", "running");
  await screen.findByRole("heading", { name: "Models", level: 3 });
  const page = document.body.textContent ?? "";
  // One attempt finished and one did not: two ended, said as one number.
  expect(page).toContain("2 of 4");
  expect(page).not.toMatch(/did not finish/i);
  expect(page).toContain("2 at work");
  const models = screen.getByRole("heading", { name: "Models", level: 3 }).parentElement!;
  expect(models.textContent).toContain("Fable 5.2");
  expect(models.textContent).not.toMatch(/\d of \d/);
});

it("asks before it removes a test", async () => {
  const calls = open("twelve", "tests");
  fireEvent.click(await screen.findByRole("button", { name: /^Plan the ticketing move/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove…" }));
  await waitFor(() => expect(headConfirm()?.title).toBe("Remove “Plan the ticketing move”?"));
  expect(headConfirm()).toMatchObject({ action: "Remove", danger: true });
  expect(calls.mock.calls.some(([method]) => method === "tests.tasks.remove")).toBe(false);
  cancelConfirms();
});

it("says when a test's results cannot be read, and reads them again on Retry", async () => {
  const host = fixtureHost("twelve");
  let refuse = true;
  answerWith((method, params) => (method === "tests.judge.get" && params.taskId === "pricing" && refuse ? Promise.reject(new Error("refused: the box is out of reach")) : host(method, params)));
  render(
    <TooltipProvider>
      <Live />
    </TooltipProvider>,
  );
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("These results could not be read");
  expect(alert.textContent).toContain("The box is out of reach");
  refuse = false;
  fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(/The pricing page now leads/)).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("asks before it stops a run", async () => {
  const calls = open("running", "running");
  fireEvent.click(await screen.findByRole("button", { name: "Stop…" }));
  await waitFor(() => expect(headConfirm()?.title).toBe("Stop “Twelve tests, four models”?"));
  expect(headConfirm()).toMatchObject({ action: "Stop", danger: true });
  expect(calls.mock.calls.some(([method]) => method === "tests.run.stop")).toBe(false);
  cancelConfirms();
});

it("draws Allow network off, and a new test sends no network", async () => {
  open("twelve", "tests");
  fireEvent.click((await screen.findAllByRole("button", { name: "New test…" }))[0]!);
  const box = await screen.findByRole("checkbox", { name: /Allow network/ });
  expect(box.getAttribute("aria-checked")).toBe("false");
  expect(box.hasAttribute("data-disabled") || box.getAttribute("aria-disabled") === "true").toBe(true);
  expect(screen.getByText("Not yet: every test runs with no network.")).toBeTruthy();
});

it("is listed under Pages only while a view answers the door", () => {
  const ids = () => directory(false, true, false).flatMap((g) => g.items.map((i) => i.id));
  expect(ids()).not.toContain("modelTests");
  const off = onModelTestsDoor(() => {});
  expect(ids()).toContain("modelTests");
  off();
  expect(ids()).not.toContain("modelTests");
});
