// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SisterExchange } from "@shared/contract-sister";
import { afterEach, expect, it, vi } from "vitest";
import { MadeResources, SisterHost } from "./MadeResource";

// What the host gives for a page (host.ts open): a sealed page's own html, or her kit page drawn from its parts.
const h = vi.hoisted(() => ({ change: vi.fn(async (): Promise<object> => ({ html: "<p>The week, read</p>" })), modal: vi.fn() }));
vi.mock("../resources/page", async (real) => ({ ...(await real<typeof import("../resources/page")>()), PageModal: (p: object) => (h.modal(p), <div data-page-modal="" />) }));
vi.mock("../resources/actions", async (real) => ({ ...(await real<typeof import("../resources/actions")>()), change: h.change, failed: vi.fn() }));

const ex = (over: Partial<SisterExchange>): SisterExchange => ({
  id: 1, question: "q", askedAt: 0, answer: "a", state: "done", firstWordAt: null, endedAt: null, model: null, sources: [], unknown: null, reading: null, error: null, ...over,
});
afterEach(cleanup);

it("a page she filed is a row with its title and its kind, and a sealed page opens in the saved-page reader from its host", async () => {
  render(<SisterHost value="env"><MadeResources exchange={ex({ made: [{ kind: "resource", id: "r1", name: "The week", changedAt: 1 }] })} /></SisterHost>);
  const row = screen.getByRole("button", { name: /The week/ });
  expect(row.textContent).toBe("The weekPage, in Resources");
  fireEvent.click(row);
  expect(h.change).toHaveBeenCalledWith("env", { act: "open", id: "r1" });
  const page = await waitFor(() => screen.getByTitle("The week"));
  expect(page.getAttribute("srcdoc")).toBe("<p>The week, read</p>");
  expect(page.getAttribute("sandbox")).toBe("");
});

it("her kit page opens in the page reader as a kit page, said as hers, once however many answers are open", async () => {
  h.change.mockResolvedValueOnce({ page: { sessionId: "run_ab", pageId: "v12", title: "The week", kit: 1 } });
  const made = (id: string, name: string) => ex({ made: [{ kind: "resource", id, name, changedAt: 1 }] });
  const { container } = render(<SisterHost value="env"><MadeResources exchange={made("r1", "The week")} /><MadeResources exchange={made("r2", "The plan")} /></SisterHost>);
  fireEvent.click(screen.getByRole("button", { name: /The week/ }));
  await waitFor(() => expect(h.modal).toHaveBeenCalledWith(expect.objectContaining({ page: expect.objectContaining({ environmentId: "env", sessionId: "run_ab", pageId: "v12", kit: true, made: expect.stringMatching(/^Sister, /) }) })));
  expect(container.querySelectorAll("[data-page-modal]")).toHaveLength(1);
  expect(screen.queryByTitle("The week")).toBeNull();
});

it("draws nothing when she filed nothing, or outside her face", () => {
  const { container, rerender } = render(<SisterHost value="env"><MadeResources exchange={ex({})} /></SisterHost>);
  expect(container.innerHTML).toBe("");
  rerender(<MadeResources exchange={ex({ made: [{ kind: "resource", id: "r1", name: "x", changedAt: 1 }] })} />);
  expect(container.innerHTML).toBe("");
});
