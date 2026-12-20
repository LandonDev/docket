// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SisterExchange } from "@shared/contract-sister";
import { afterEach, expect, it, vi } from "vitest";
import { MadeResources, SisterHost } from "./MadeResource";

// What the host gives for a page she filed (host.ts open): the saved page's own html.
const h = vi.hoisted(() => ({ change: vi.fn(async () => ({ html: "<p>The week, read</p>" })) }));
vi.mock("../resources/actions", async (real) => ({ ...(await real<typeof import("../resources/actions")>()), change: h.change, failed: vi.fn() }));

const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 1, question: "q", askedAt: 0, answer: "a", state: "done", firstWordAt: null, endedAt: null, model: null, sources: [], unknown: null, reading: null, error: null, ...over,
});
afterEach(cleanup);

it("a page she filed is a row with its title and its kind, and opens in the saved-page reader from its host", async () => {
  render(<SisterHost value="env"><MadeResources exchange={ex({ made: [{ kind: "resource", id: "r1", name: "The week", changedAt: 1 }] })} /></SisterHost>);
  const row = screen.getByRole("button", { name: /The week/ });
  expect(row.textContent).toBe("The weekPage");
  fireEvent.click(row);
  expect(h.change).toHaveBeenCalledWith("env", { act: "open", id: "r1" });
  const page = await waitFor(() => screen.getByTitle("The week"));
  expect(page.getAttribute("srcdoc")).toBe("<p>The week, read</p>");
  expect(page.getAttribute("sandbox")).toBe("");
});

it("draws nothing when she filed nothing, or outside her face", () => {
  const { container, rerender } = render(<SisterHost value="env"><MadeResources exchange={ex({})} /></SisterHost>);
  expect(container.innerHTML).toBe("");
  rerender(<MadeResources exchange={ex({ made: [{ kind: "resource", id: "r1", name: "x", changedAt: 1 }] })} />);
  expect(container.innerHTML).toBe("");
});
