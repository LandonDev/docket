// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ResearchBoard } from "../../lib/threads/researchBoard";
import type { Session } from "../../lib/session";

const docs: Record<string, string> = {};
vi.mock("../../hooks/usePlanFile", () => ({ usePlanFile: (path: string | null) => (path ? (docs[path] ?? null) : null) }));
const metas: Record<string, { status?: string; title?: string; planPath?: string }> = {};
const blocksOf: Record<string, unknown[]> = {};
vi.mock("../../lib/tcserver/store", () => ({
  sessionStore: {
    subscribe: () => () => {},
    onMetaChange: () => () => {},
    metaOf: (id: string) => metas[id] ?? null,
    get: (id: string) => (blocksOf[id] ? { blocks: blocksOf[id] } : null),
  },
}));
let board: ResearchBoard = { angles: [], sources: 0, searches: 0 };
vi.mock("../../lib/threads/researchBoard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/threads/researchBoard")>()),
  foldResearchBoard: () => board,
}));
vi.mock("../AgentMarkdown", () => ({ AgentMarkdown: ({ text }: { text: string }) => <div data-md>{text}</div> }));
vi.mock("./fleet/AgentDetail", () => ({ AgentDetail: () => null }));
vi.mock("./SplitShell", () => ({
  SplitShell: (p: { board: React.ReactNode; title?: React.ReactNode; detail?: React.ReactNode; actions?: React.ReactNode; narrowFold?: boolean }) => (
    <div data-narrow-fold={p.narrowFold ? "" : undefined}>
      <header data-view-header>
        <span>{p.title}</span>
        <span data-detail>{p.detail}</span>
        {p.actions}
      </header>
      {p.board}
    </div>
  ),
}));

import { ResearchView, withoutTitle } from "./ResearchView";

const REPORT = "/repo/.temp-code/reports/r1.md";

const session = (over: Partial<Session> = {}): Session =>
  ({
    id: "r1",
    environmentId: "local",
    title: "Why is the build slow?",
    cwd: "/repo",
    planPath: REPORT,
    threadType: "research",
    status: "idle",
    blocks: [],
    thread: { sources: [{}], agents: ["a1", "a2"] },
    ...over,
  }) as unknown as Session;

const props = (s: Session, onOpenFile = vi.fn()) =>
  ({ session: s, renderChat: () => null, onOpenFile, onOpenDiff: () => {} }) as unknown as Parameters<typeof ResearchView>[0];

afterEach(() => {
  cleanup();
  for (const k of Object.keys(docs)) delete docs[k];
  for (const k of Object.keys(metas)) delete metas[k];
  for (const k of Object.keys(blocksOf)) delete blocksOf[k];
});

function seed(): void {
  board = {
    sources: 18,
    searches: 6,
    angles: [
      {
        agentId: "r1",
        label: "",
        queries: [{ query: null, sources: [{ callId: "c0", url: "https://own.dev/x", title: "Own" }] }],
      },
      {
        agentId: "a1",
        label: "Bundler",
        queries: [
          {
            query: "vite cold start",
            sources: [{ callId: "c1", url: "https://www.vitejs.dev/guide", title: "Vite guide", claim: "Pre-bundling is cached" }],
          },
        ],
      },
    ],
  };
  metas.a1 = { status: "running", title: "Bundler angle", planPath: "/repo/.temp-code/reports/a1.md" };
  metas.a2 = { status: "idle", title: "Cache angle" };
  blocksOf.a1 = [{ role: "tool", tool: { name: "WebFetch" } }];
  docs["/repo/.temp-code/reports/a1.md"] = "---\nsummary: Vite caches deps\n---\nbody";
}

describe("the research view", () => {
  it("clips horizontal overhang in its research scroller", () => {
    seed();
    const { container } = render(<ResearchView {...props(session())} />);
    expect(container.querySelector(".overflow-y-auto")?.classList.contains("overflow-x-hidden")).toBe(true);
  });

  it("keeps its board whole in a narrow pane: the shell folds the chat over it", () => {
    seed();
    render(<ResearchView {...props(session())} />);
    expect(document.querySelector("[data-narrow-fold]")).not.toBeNull();
  });

  it("states the header's facts as one comma run, no middle dot, and opens the report", () => {
    seed();
    docs[REPORT] = "---\ntitle: Build speed\nstatus: draft\n---\n";
    const onOpenFile = vi.fn();
    render(<ResearchView {...props(session(), onOpenFile)} />);
    expect(document.querySelector("[data-detail]")?.textContent).toBe("1 of 2 angles, 18 sources, 6 searches");
    // A fact gives way whole: under a 30rem header the searches leave, comma and all, never cut mid-word.
    const searches = document.querySelector("[data-detail] [data-fact=searches]")!;
    expect(searches.textContent).toBe(", 6 searches");
    expect(searches.className).toBe("@max-[30rem]/header:hidden");
    expect((document.querySelector("[data-view-header]") as HTMLElement).textContent).not.toContain("·");
    fireEvent.click(screen.getByRole("button", { name: "Open the report" }));
    expect(onOpenFile).toHaveBeenCalledWith(REPORT);
  });

  it("the header is titled by the report, said once: no second heading under it", () => {
    docs[REPORT] = "---\ntitle: Build speed\nstatus: draft\n---\n";
    const view = render(<ResearchView {...props(session({ status: "running" }))} />);
    expect(document.querySelector("[data-view-header]")?.textContent).toContain("Build speed");
    expect(screen.getAllByText("Build speed")).toHaveLength(1);
    expect(document.querySelector("h2")).toBeNull();
    view.unmount();
    // A report with no title yet: the thread's; a complete body drops a # heading the header says.
    docs[REPORT] = "# Build speed\n\nthe findings\n";
    render(<ResearchView {...props(session())} />);
    expect(document.querySelector("[data-view-header]")?.textContent).toContain("Build speed");
    expect(withoutTitle("# Build speed\n\nthe findings", "Build speed")).toBe("\nthe findings");
    expect(withoutTitle("# Other\nx", "Build speed")).toBe("# Other\nx");
  });

  it("an unfinished report shows its state and summary; a complete one renders the body", () => {
    docs[REPORT] = "---\ntitle: Build speed\nstatus: draft\nsummary: Three causes so far\n---\nhidden body";
    const view = render(<ResearchView {...props(session({ status: "running", statusDetail: "Waiting on Bundler angle and 1 more" }))} />);
    expect(screen.getByText("Build speed")).toBeTruthy();
    // R1-O1: the thread's own detail, as its chat's working line says it; never a fixed "Writing".
    expect(screen.getByText("Waiting on Bundler angle and 1 more")).toBeTruthy();
    expect(screen.queryByText("Writing")).toBeNull();
    expect(screen.getByText("Three causes so far")).toBeTruthy();
    expect(document.querySelector("[data-md]")).toBeNull();
    view.unmount();
    // With no detail from the host, the word alone.
    const bare = render(<ResearchView {...props(session({ status: "running" }))} />);
    expect(screen.getByText("Working")).toBeTruthy();
    expect(screen.queryByText("Writing")).toBeNull();
    bare.unmount();
    docs[REPORT] = "---\ntitle: Build speed\nstatus: complete\n---\nthe findings";
    render(<ResearchView {...props(session())} />);
    expect(document.querySelector("[data-md]")?.textContent).toBe("the findings");
    expect(screen.queryByText("Writing")).toBeNull();
  });

  it("a live angle shows Working with what it is doing, and its findings open their file", () => {
    seed();
    const onOpenFile = vi.fn();
    render(<ResearchView {...props(session(), onOpenFile)} />);
    const angle = screen.getByRole("button", { name: /Bundler angle/ });
    expect(angle.textContent).toContain("Working");
    expect(angle.textContent).toContain("Reading");
    fireEvent.click(screen.getByRole("button", { name: "Vite caches deps" }));
    expect(onOpenFile).toHaveBeenCalledWith("/repo/.temp-code/reports/a1.md");
  });

  it("an angle waiting on an answer shows Needs you, and the report counts only running angles as still running", () => {
    seed();
    metas.a1 = { ...metas.a1, status: "waiting" };
    metas.a2 = { status: "running", title: "Cache angle" };
    docs[REPORT] = "---\ntitle: Build speed\nstatus: complete\n---\nthe findings";
    render(<ResearchView {...props(session())} />);
    const waiting = screen.getByRole("button", { name: /Bundler angle/ });
    expect(waiting.textContent).toContain("Needs you");
    expect(waiting.textContent).not.toContain("Working");
    expect(screen.getByRole("button", { name: /Cache angle/ }).textContent).toContain("Working");
    expect(screen.getByText("1 angle still running")).toBeTruthy();
    // R1-O10: the angle's own row spins; the line that counts it holds still.
    const line = screen.getByText("1 angle still running").closest("[data-slot=status-mark]")!;
    expect(line.querySelector("[data-slot=working-dot]")).toBeTruthy();
    expect(line.querySelector("[data-slot=spinner]")).toBeNull();
    // Waiting is not settled either: neither angle is done.
    expect(document.querySelector("[data-detail]")?.textContent).toMatch(/^0 of 2 angles/);
  });

  it("counts only finished angles, and a queued or paused angle says its state on its row", () => {
    seed();
    metas.a1 = { status: "queued", title: "Bundler angle" };
    metas.a2 = { status: "paused", title: "Cache angle" };
    docs[REPORT] = "---\ntitle: Build speed\nstatus: draft\n---\n";
    const view = render(<ResearchView {...props(session())} />);
    expect(document.querySelector("[data-detail]")?.textContent).toMatch(/^0 of 2 angles/);
    expect(screen.getByRole("button", { name: /Bundler angle/ }).textContent).toContain("Queued");
    expect(screen.getByRole("button", { name: /Cache angle/ }).textContent).toContain("Paused");
    view.unmount();
    // Done, idle after its turn and failed are finished; a finished row says nothing, a failed one says so.
    metas.a1 = { status: "error", title: "Bundler angle" };
    metas.a2 = { status: "idle", title: "Cache angle" };
    render(<ResearchView {...props(session())} />);
    expect(document.querySelector("[data-detail]")?.textContent).toMatch(/^2 of 2 angles/);
    expect(screen.getByRole("button", { name: /Bundler angle/ }).textContent).toContain("Failed");
    expect(screen.getByRole("button", { name: /Cache angle/ }).textContent).toBe("Cache angle");
  });

  it("a source opens its address, shows its host and its claim", () => {
    seed();
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    render(<ResearchView {...props(session())} />);
    const source = screen.getByRole("button", { name: /Vite guide/ });
    expect(source.textContent).toContain("vitejs.dev");
    expect(source.textContent).toContain("Pre-bundling is cached");
    // R1-O11: the favicon starts where its query's text does (8px + a 12px glyph + 8px), under it.
    const query = screen.getByText("vite cold start").parentElement!;
    expect(query.className.split(/\s+/)).toEqual(expect.arrayContaining(["px-2", "gap-2"]));
    expect(source.className.split(/\s+/)).toContain("pl-7");
    fireEvent.click(source);
    expect(open).toHaveBeenCalledWith("https://www.vitejs.dev/guide", "_blank");
    open.mockRestore();
  });

  it("the root's own research is not a button", () => {
    seed();
    render(<ResearchView {...props(session())} />);
    expect(screen.getByText("Direct research").closest("button")).toBeNull();
  });
});

describe("press and hover", () => {
  it("an angle's row hovers at /5 (never muted, which means selected) and presses to /12, at once as an ItemButton does", () => {
    seed();
    render(<ResearchView {...props(session())} />);
    const angle = screen.getByRole("button", { name: /Bundler angle/ });
    for (const c of ["hover:bg-foreground/5", "active:bg-foreground/12"]) expect(angle.className).toContain(c);
    expect(angle.className).not.toMatch(/(?:^|\s)hover:bg-muted/);
  });
});
