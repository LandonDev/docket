// @vitest-environment jsdom
/**
 * The document kind's body around the editor (docs/DESIGN.md "The canvas
 * pane", Document): bones while it opens, at the frame's insets; a failed
 * open said once on the state line with nothing pulsing under it; Share only
 * on what can be shared; Ask's chip as the frame takes it.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanvasItem } from "@shared/work";
import type { CanvasShell, StatusLine } from "../canvas/kind";

const opening = vi.hoisted(() => ({ fail: (_: Error) => {}, made: 0, named: [] as unknown[][], note: (): Promise<unknown> => Promise.resolve(null) }));
vi.mock("./host", () => ({
  // No save facts: the save line's own test is docs.test.ts.
  savesOf: () => ({ now: () => null, listen: () => () => undefined, retry: () => undefined, replace: () => undefined }),
  docHost: (env: string, ...named: unknown[]) => (opening.made++, opening.named.push(named), { env, open: () => new Promise((_, reject) => (opening.fail = reject)), note: () => opening.note() }),
  servedBy: () => null,
}));
const conn = vi.hoisted(() => ({ asked: [] as Array<{ method: string; params: unknown }>, answer: (_method: string): Promise<unknown> => Promise.resolve([]) }));
vi.mock("../../lib/connection", () => ({
  registry: {
    onLink: () => () => undefined,
    linkOf: () => ({ request: (method: string, params: unknown) => (conn.asked.push({ method, params }), conn.answer(method)), onPush: () => () => undefined }),
  },
}));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock("../../components/ui/toaster", () => ({ loadToast: async () => ({ error: (m: string) => void toasts.push(m) }) }));

const looked = vi.hoisted(() => ({ calls: [] as Array<{ env: string; item: { sessionId: string; source: unknown }; principals: readonly string[] }>, faceFor: (user: { id: string }) => `face:${user.id}` }));
vi.mock("../guests/faces", () => ({
  useGuestFaces: (env: string, item: { sessionId: string; source: unknown }, principals: readonly string[]) => (looked.calls.push({ env, item, principals }), { faceFor: looked.faceFor, dress: (people: unknown) => people, hostFaces: null }),
}));

const { Body, Bar, Scroller, TitleField, markOpen, selectionChip, useDocFaces, useDocReview, useDocument } = await import("./DocumentCanvas");
const { docThreads } = await import("./threads");

afterEach(cleanup);

const FILE = { at: "file", host: "box", path: "/w/Run of show.tcdoc" } as const;
const ITEM = { id: "d1", sessionId: "t1", kind: "document", title: "Run of show", source: FILE } as CanvasItem;

describe("the document's body", () => {
  it("draws its bones with the item's name while it opens, and the centred failure with Retry once it cannot; it tells the frame it has not opened, so History waits", async () => {
    const lines: (StatusLine | null)[] = [];
    const ready: boolean[] = [];
    const shell = { statusLine: (line: StatusLine | null) => void lines.push(line), ready: (r: boolean) => void ready.push(r), more: () => {} } as unknown as CanvasShell;
    const { container } = render(<Body item={ITEM} source={FILE} env="box" state={undefined} setState={() => {}} shell={shell} />);
    expect(screen.getByRole("heading", { name: "Run of show" })).toBeTruthy();
    expect(container.querySelector("[skullet-loading]")).not.toBeNull();
    expect(ready).toEqual([false]);
    await act(async () => opening.fail(new Error("That file is not there any more")));
    const failed = await waitFor(() => {
      const found = container.querySelector<HTMLElement>("[data-canvas-failed]");
      expect(found).not.toBeNull();
      return found!;
    });
    expect(failed.textContent).toContain("Couldn't open this document");
    expect(failed.textContent).toContain("That file is not there any more");
    expect(within(failed).getByRole("button", { name: "Retry" })).toBeTruthy();
    // One shape a failure: never a red state line over a blank pane.
    expect(lines.filter((l) => l?.tone === "failed")).toEqual([]);
    expect(container.querySelector("[skullet-loading]")).toBeNull();
    expect(container.querySelector("[aria-busy]")).toBeNull();
    expect(ready.at(-1)).toBe(false);
    // Council round 12 (the walk): Retry dropped to bones at once. The failure stays, Retry spinning, until the open answers.
    const made = opening.made;
    fireEvent.click(within(failed).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(opening.made).toBe(made + 1));
    expect(failed.isConnected).toBe(true);
    expect(container.querySelector("[skullet-loading]")).toBeNull();
    expect(within(failed).getByRole("button", { name: "Retry" }).querySelector("[data-busy]")).not.toBeNull();
    await act(async () => opening.fail(new Error("Still not there")));
    await waitFor(() => expect(container.querySelector("[data-canvas-failed]")?.textContent).toContain("Still not there"));
    expect(within(container.querySelector<HTMLElement>("[data-canvas-failed]")!).getByRole("button", { name: "Retry" }).querySelector("[data-busy]")).toBeNull();
  });


  it("draws a LifeOS note kept as text as its page, read only, with no failure and no Retry; Make it a document only where LifeOS would make one", async () => {
    const NOTE = { at: "lifeos", table: "projectDocs", id: "n1" } as const;
    const shell = { statusLine: () => {}, ready: () => {}, more: () => {} } as unknown as CanvasShell;
    opening.note = () => Promise.resolve({ title: "Talking points", markdown: "## C12\n\nMass Edit warns on conflicts.", why: "off", canMake: false });
    const { container, unmount } = render(<Body item={{ ...ITEM, source: NOTE }} source={NOTE} env="box" state={undefined} setState={() => {}} shell={shell} />);
    await act(async () => opening.fail(new Error("LifeOS keeps this note as text, not as a document.")));
    const page = await waitFor(() => {
      const found = container.querySelector<HTMLElement>("[data-doc-note]");
      expect(found).not.toBeNull();
      return found!;
    });
    await waitFor(() => expect(page.textContent).toContain("Mass Edit warns on conflicts."));
    const line = page.querySelector<HTMLElement>("[data-quiet-line]")!;
    expect(line.textContent).toContain("Read only");
    expect(line.textContent).toContain("LifeOS keeps this note as text.");
    expect(container.querySelector("[data-canvas-failed]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Make it a document" })).toBeNull();
    unmount();
    // block documents came on since: its one press opens it again, and the open makes it a document
    opening.note = () => Promise.resolve({ title: "Talking points", markdown: "Text", why: "off", canMake: true });
    const again = render(<Body item={{ ...ITEM, source: NOTE }} source={NOTE} env="box" state={undefined} setState={() => {}} shell={shell} />);
    await act(async () => opening.fail(new Error("LifeOS keeps this note as text, not as a document.")));
    const make = await waitFor(() => within(again.container).getByRole("button", { name: "Make it a document" }));
    const made = opening.made;
    fireEvent.click(make);
    await waitFor(() => expect(opening.made).toBe(made + 1));
    opening.note = () => Promise.resolve(null);
  });

  it("says a note too long to be a document is read only for that, and a source that is no note fails as before", async () => {
    const NOTE = { at: "lifeos", table: "projectDocs", id: "n2" } as const;
    const shell = { statusLine: () => {}, ready: () => {}, more: () => {} } as unknown as CanvasShell;
    opening.note = () => Promise.resolve({ title: "Minutes", markdown: "Long", why: "long", canMake: false });
    const { container } = render(<Body item={{ ...ITEM, source: NOTE }} source={NOTE} env="box" state={undefined} setState={() => {}} shell={shell} />);
    await act(async () => opening.fail(new Error("LifeOS keeps this note as text, not as a document.")));
    await waitFor(() => expect(container.querySelector("[data-quiet-line]")?.textContent).toContain("too long for LifeOS to make a document of"));
    cleanup();
    // a .tcdoc's failure never asks for a note
    let asked = 0;
    opening.note = () => (asked++, Promise.resolve(null));
    const file = render(<Body item={ITEM} source={FILE} env="box" state={undefined} setState={() => {}} shell={shell} />);
    await act(async () => opening.fail(new Error("That file is not there any more")));
    await waitFor(() => expect(file.container.querySelector("[data-canvas-failed]")).not.toBeNull());
    expect(asked).toBe(0);
    opening.note = () => Promise.resolve(null);
  });

  it("names its bones as the tab does, never with Docket's own .tcdoc (council R2-A2)", () => {
    const shell = { statusLine: () => {}, ready: () => {}, more: () => {} } as unknown as CanvasShell;
    render(<Body item={{ ...ITEM, title: "Run of show.tcdoc" }} source={FILE} env="box" state={undefined} setState={() => {}} shell={shell} />);
    expect(screen.getByRole("heading", { name: "Run of show" })).toBeTruthy();
  });
  it("opens once for the same source: a canvas push's new copy of the item reopens nothing; another document opens", () => {
    const shell = { statusLine: () => {}, ready: () => {}, more: () => {} } as unknown as CanvasShell;
    const made = opening.made;
    const at = (source: typeof FILE | { at: "file"; host: string; path: string }) => <Body item={{ ...ITEM, source }} source={source} env="box" state={undefined} setState={() => {}} shell={shell} />;
    const { rerender } = render(at(FILE));
    rerender(at({ ...FILE }));
    rerender(at({ ...FILE }));
    expect(opening.made - made).toBe(1);
    rerender(at({ ...FILE, path: "/w/Budget.tcdoc" }));
    expect(opening.made - made).toBe(2);
  });
});

describe("the document's mode", () => {
  it("a change the host refuses puts back the mode he had before the press", async () => {
    let refuse = false;
    const host = {
      env: "box",
      onPush: () => () => undefined,
      threads: () => new Promise(() => undefined),
      mode: async (mode: string) => {
        if (refuse) throw new Error("not now");
        return { mode };
      },
    } as never;
    const open = { doc: "file:x", source: FILE, mode: "writes", shared: false, written: null, me: "owner", names: {} } as never;
    const { result } = renderHook(() => useDocument(host, open));
    await act(async () => result.current.setMode("suggests"));
    expect(result.current.mode).toBe("suggests");
    refuse = true;
    await act(async () => result.current.setMode("writes"));
    expect(result.current.mode).toBe("suggests");
  });
});

describe("the document's kept place", () => {
  it("comes back once the document is open and laid out tall enough to hold it, never over the bones", () => {
    // How tall the scrolled page is; the editor lays out after it mounts.
    let tall = 120;
    const height = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => tall);
    const client = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
    const watched: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private fire: () => void) {}
        observe() {
          watched.push(this.fire);
        }
        disconnect() {}
      },
    );
    try {
      const page = (ready: boolean) => (
        <Scroller scrollTop={600} ready={ready} onScroll={() => undefined}>
          {() => <div data-page />}
        </Scroller>
      );
      const { container, rerender } = render(page(false));
      const scroller = container.querySelector("[data-doc-scroller]") as HTMLElement;
      // While it opens, the bones keep the top.
      expect(scroller.scrollTop).toBe(0);
      // Open, but the editor has not laid out: the place waits rather than clamp to a short page.
      rerender(page(true));
      expect(scroller.scrollTop).toBe(0);
      // The editor lays out: the kept place comes back.
      tall = 1400;
      act(() => watched.forEach((fire) => fire()));
      expect(scroller.scrollTop).toBe(600);
    } finally {
      height.mockRestore();
      client.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

describe("the document's title", () => {
  it("puts a refused rename back, and says why once", async () => {
    const rename = vi.fn(async () => {
      throw new Error("LifeOS did not answer");
    });
    render(<TitleField text="Run of show" rename={rename} />);
    const field = screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "Run of show, final" } });
    await act(async () => fireEvent.blur(field));
    expect(rename).toHaveBeenCalledWith("Run of show, final");
    await waitFor(() => expect(toasts).toEqual(["LifeOS did not answer"]));
    expect(field.value).toBe("Run of show");
  });

  it("takes the one focus ring, inset into the gutter so the words keep the text's edge", () => {
    render(<TitleField text="Run of show" rename={vi.fn(async () => {})} />);
    const field = screen.getByRole("textbox", { name: "Title" });
    for (const c of ["focus-ring", "-mx-1.5", "px-1.5", "rounded-md"]) expect(field.className.split(" ")).toContain(c);
  });
});

describe("the document's bar", () => {
  const LIFEOS = { at: "lifeos", table: "docs", id: "kd1" } as const;
  const bar = (source: CanvasItem["source"]) => <Bar item={{ ...ITEM, source }} source={source} env="box" state={undefined} setState={() => {}} shell={{} as CanvasShell} />;

  it("holds the bar's place with a bone while it opens, then draws Share on a LifeOS document and on one kept as a file", () => {
    const { container, unmount } = render(bar(FILE));
    // Before the body has said, and while it opens: the bone.
    expect(container.querySelector("[data-bone]")).not.toBeNull();
    act(() => markOpen(ITEM.id, "open"));
    expect(screen.getByRole("button", { name: "Share" })).toBeTruthy();
    unmount();
    act(() => markOpen(ITEM.id, "opening"));
    const view = render(bar(LIFEOS));
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    expect(view.container.querySelector("[data-bone]")).not.toBeNull();
    act(() => markOpen(ITEM.id, "open"));
    // Led by its glyph, as the bar's other tools are.
    expect(screen.getByRole("button", { name: "Share" }).querySelector("svg")).not.toBeNull();
    act(() => markOpen(ITEM.id, "failed"));
    expect(view.container.innerHTML).toBe("");
    act(() => markOpen(ITEM.id, null));
  });

  it("holds the bar's place, empty, for a Word file while it becomes a document of its own", () => {
    const word = { at: "file", host: "box", path: "/w/Plan.docx" } as const;
    const { container } = render(bar(word));
    // The document it becomes has a bar: the hold keeps the bar 32px so the body does not drop when it lands, and it
    // is no bone, which a failed import would leave standing.
    expect(container.querySelector("[data-bar-hold]")).not.toBeNull();
    expect(container.querySelector("[data-bone]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
  });

  it("offers no Share on a document that did not open", async () => {
    const lines: (StatusLine | null)[] = [];
    const shell = { statusLine: (line: StatusLine | null) => void lines.push(line), more: () => {} } as unknown as CanvasShell;
    const item = { ...ITEM, source: LIFEOS };
    render(
      <>
        {bar(LIFEOS)}
        <Body item={item} source={LIFEOS} env="box" state={undefined} setState={() => {}} shell={shell} />
      </>,
    );
    await act(async () => opening.fail(new Error("not connected")));
    await waitFor(() => expect(document.querySelector("[data-canvas-failed]")?.textContent).toContain("Couldn't open this document"));
    expect(lines.filter((l) => l?.tone === "failed")).toEqual([]);
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    // Nor a bone: the bar has nothing, so it goes, and the failure is the tab row and the state line.
    expect(document.querySelector("[data-bone]")).toBeNull();
  });
});

describe("Ask on a document's selection", () => {
  it("is the frame's chip: the first 40 characters in quotes, then the document's name", () => {
    const open = { title: "Run of show", source: FILE };
    expect(selectionChip("Pools  run\non 24 stations", open)).toEqual({ kind: "selection", label: "“Pools run on 24 stations”, Run of show", ref: FILE, quote: "Pools  run\non 24 stations" });
    expect(selectionChip("x".repeat(50), open).label).toBe(`“${"x".repeat(40)}…”, Run of show`);
  });
});

describe("a mail's attachment as a document", () => {
  const MAIL = { at: "mail", threadId: "mt1", messageId: "mm1", partId: "2", name: "Brief.docx" } as const;
  const ATT = { ...ITEM, id: "a1", sessionId: "mailpane_w1", title: "Brief.docx", source: MAIL } as CanvasItem;

  it("is read once into a document beside the host's copy and opened by its item; a failed read says so with Retry", async () => {
    conn.asked.length = 0;
    let fail = true;
    conn.answer = (method) =>
      method !== "work.formats.import" ? Promise.resolve([]) : fail ? Promise.reject(new Error("LibreOffice is not installed here")) : Promise.resolve({ source: MAIL, title: "Brief", warnings: [], outsiders: false });
    const lines: (StatusLine | null)[] = [];
    const shell = { statusLine: (line: StatusLine | null) => void lines.push(line), ready: () => {}, more: () => {} } as unknown as CanvasShell;
    render(<Body item={ATT} source={MAIL} env="box" state={undefined} setState={() => {}} shell={shell} />);
    const failed = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-canvas-failed]");
      expect(found).not.toBeNull();
      return found!;
    });
    expect(failed.textContent).toContain("Couldn't open this document");
    // The program's name never reaches him: what he can do instead (workErrorWords).
    expect(failed.textContent).toContain("Install them under Settings, Connections, Conversion tools.");
    expect(failed.textContent).not.toContain("LibreOffice");
    // The item stays the attachment: nothing opens in its place, and no thread is named.
    expect(conn.asked).toEqual([{ method: "work.formats.import", params: { itemId: "a1", from: { at: "source", source: MAIL } } }]);
    fail = false;
    // Council round 12 (the walk): Retry dropped to bones at once. The failure stays, Retry spinning, until the read answers.
    let answer!: () => void;
    conn.answer = (method) => (method !== "work.formats.import" ? Promise.resolve([]) : new Promise((r) => (answer = () => r({ source: MAIL, title: "Brief", warnings: [], outsiders: false }))));
    await act(async () => fireEvent.click(within(failed).getByRole("button", { name: "Retry" })));
    expect(failed.isConnected).toBe(true);
    expect(within(failed).getByRole("button", { name: "Retry" }).querySelector("[data-busy]")).not.toBeNull();
    await act(async () => answer());
    await waitFor(() => expect(document.querySelector("[data-canvas-failed]")).toBeNull());
    expect(conn.asked.filter((a) => a.method === "work.formats.import")).toHaveLength(2);
    // The document it became opens (here the host's open waits): its bones, under the attachment's name.
    expect(screen.getByRole("heading", { name: "Brief.docx" })).toBeTruthy();
    // Named by the attachment and its item, never by the host's copy's path: a key's fence would refuse that.
    await waitFor(() => expect(opening.named.at(-1)).toEqual([MAIL, "a1"]));
  });

  it("offers no Share in the bar", () => {
    act(() => markOpen("a1", "open"));
    const { container } = render(<Bar item={ATT} source={MAIL} env="box" state={undefined} setState={() => {}} shell={{} as CanvasShell} />);
    expect(container.innerHTML).toBe("");
  });

  it("Keep as document saves it to the workspace and imports that copy into the pane, in the attachment's place", async () => {
    conn.asked.length = 0;
    conn.answer = (method) => Promise.resolve(method === "work.canvas.keep" ? { path: "/Cosmic/Brief.docx", name: "Brief.docx" } : { source: { at: "file", host: "box", path: "/Cosmic/Brief.tcdoc" }, title: "Brief", warnings: [], outsiders: false });
    const { keepAsDocument } = await import("../formats/Import");
    await keepAsDocument("box", { id: "a1", sessionId: "mailpane_w1" });
    expect(conn.asked).toEqual([
      { method: "work.canvas.keep", params: { itemId: "a1" } },
      { method: "work.formats.import", params: { sessionId: "mailpane_w1", itemId: "a1", from: { at: "source", source: { at: "file", host: "box", path: "/Cosmic/Brief.docx" } } } },
    ]);
  });
});

describe("a document he may only view", () => {
  function Probe({ role, shell }: { role: "edit" | "view"; shell: CanvasShell }) {
    const source = { at: "file", host: "box", path: `/data/canvas/mailpane_w1/a1/file/Brief-${role}.tcdoc` } as const;
    useDocReview({ env: "box" } as never, { doc: "d", source, title: "Brief", role, shared: false, mode: "suggests", written: null, me: "owner", names: {} } as never, shell, null);
    return null;
  }

  it("offers no change to decide, while one he may edit steps its changes with Reject and Accept", async () => {
    // A Word file's tracked change, as the import leaves it: one pending branch by its author.
    const branch = { id: "b1", baseVersionId: "v1", authors: ["external:Ada Reviewer"], label: "Ada Reviewer", at: 1, editedAt: 1, diff: { rows: [{ id: "blk1", kind: "removed" }], lines: [{ id: "blk1", left: "Doors at nine", right: null }] } };
    conn.answer = (method) => Promise.resolve(method === "work.history.branches" ? { branches: [branch], names: { "external:Ada Reviewer": "Ada Reviewer" } } : []);
    const fed = { view: [] as unknown[], edit: [] as unknown[] };
    const shellOf = (role: "view" | "edit") => ({ review: (r: unknown) => void fed[role].push(r) }) as unknown as CanvasShell;
    render(
      <>
        <Probe role="edit" shell={shellOf("edit")} />
        <Probe role="view" shell={shellOf("view")} />
      </>,
    );
    await waitFor(() => expect(fed.edit.some((r) => (r as { count?: number } | null)?.count === 1)).toBe(true));
    expect(fed.view.every((r) => r === null)).toBe(true);
  });
});

it("the document stepper exposes a page-only suggestion and sends its id on Reject", async () => {
  const branch = { id: "page-branch", baseVersionId: "v1", authors: ["agent:box:t1"], label: "Suggestions", at: 1, editedAt: 1,
    diff: { rows: [], lines: [], page: ["Header changed"] } };
  conn.answer = (method) => Promise.resolve(method === "work.history.branches" ? { branches: [branch], names: {} } : { left: 0 });
  let hooks: Parameters<CanvasShell["review"]>[0] | undefined;
  function Probe() {
    const source = { at: "file", host: "box", path: "/data/page-review.tcdoc" } as const;
    const review = useDocReview({ env: "box" } as never, { doc: "page", source, role: "edit" } as never,
      { review: (value) => { hooks = value; } } as CanvasShell, null);
    return <div>{review.pageWords?.join(", ")}</div>;
  }
  render(<Probe />);
  expect(await screen.findByText("Header changed")).toBeTruthy();
  expect(hooks?.count).toBe(1);
  await act(async () => { await hooks?.reject(0); });
  expect(conn.asked.find((req) => req.method === "work.history.decide")?.params).toMatchObject({ branchId: "page-branch", which: ["@page"], accept: false });
});

describe("pending suggestions while he types", () => {
  it("are asked again only after an edit inside a block a suggestion marks, never at a pause in another block", async () => {
    const branch = { id: "b1", baseVersionId: "v1", authors: ["agent:box:t1"], label: "Suggestions", at: 1, editedAt: 1,
      diff: { rows: [{ id: "blk1", kind: "changed", inline: [{ op: "=", text: "Doors at " }, { op: "-", text: "nine" }, { op: "+", text: "ten" }] }], lines: [{ id: "blk1", left: "Doors at nine", right: "Doors at ten" }] } };
    conn.answer = (method) => Promise.resolve(method === "work.history.branches" ? { branches: [branch], names: {} } : []);
    let changed: ((editor: unknown, context: { getChanges(): Array<{ block: { id: string } }> }) => void) | null = null;
    const editor = { onChange: (cb: typeof changed) => ((changed = cb), () => undefined) };
    const source = { at: "file", host: "box", path: "/data/typing-review.tcdoc" } as const;
    function Probe() {
      useDocReview({ env: "box" } as never, { doc: "typing", source, role: "edit" } as never, { review: () => {} } as unknown as CanvasShell, editor as never);
      return null;
    }
    conn.asked.length = 0;
    render(<Probe />);
    await waitFor(() => expect(changed).not.toBeNull());
    const asks = () => conn.asked.filter((req) => req.method === "work.history.branches" && (req.params as { source: typeof source }).source.path === source.path).length;
    const before = asks();
    act(() => changed!(editor, { getChanges: () => [{ block: { id: "blk7" } }] }));
    await new Promise((r) => setTimeout(r, 900));
    expect(asks()).toBe(before);
    act(() => changed!(editor, { getChanges: () => [{ block: { id: "blk1" } }] }));
    await waitFor(() => expect(asks()).toBe(before + 1), { timeout: 2000 });
  });
});

describe("whose face a guest wears in an open document", () => {
  const KEN = "guest:L1.ken";
  const ANA = "guest:L1.ana";
  const DOC = { at: "lifeos", table: "docs", id: "kdoc1" } as const;
  const comment = (authorMemberId: string) => ({ publicId: `c-${authorMemberId}`, body: "Hi", authorMemberId, reactions: [], createdAt: 1, updatedAt: 1, deletedAt: null });
  const thread = (id: string, authors: string[]) => ({ thread: { publicId: id, resolved: false, resolvedAt: null, resolvedByMemberId: null, createdAt: 1, updatedAt: 1, deletedAt: null }, comments: authors.map(comment) });

  it("looks up the guests who wrote its comments, though they left and are in no presence, with its carets and the open's names; asked of the pane's host and thread", async () => {
    looked.calls.length = 0;
    let rows = [thread("t1", ["owner", KEN])];
    const threads = docThreads({ threads: async () => ({ rows, names: {} }) } as never, "kdoc1");
    // The open names the owner alone, and nobody is in the document: only the comment says Ken was here.
    const { result } = renderHook(() => useDocFaces("mac", "t1", { names: { owner: "Landon Hale" }, source: DOC }, threads));
    expect(looked.calls.at(-1)).toEqual({ env: "mac", item: { sessionId: "t1", source: DOC }, principals: ["owner"] });
    // The editor reads the threads: the comment's author is handed to the lookup.
    await act(async () => void threads.adapter.subscribe("kdoc1", () => {}));
    await waitFor(() => expect(looked.calls.at(-1)!.principals).toEqual(["owner", KEN]));
    // The face the editor draws on a caret and a comment is the lookup's.
    expect(result.current.faceFor({ id: KEN, name: "Ken Ito", avatarUrl: null })).toBe(`face:${KEN}`);
    // Ana puts her caret in the document; the owner's own caret names no guest.
    act(() => result.current.seen([{ id: ANA, name: "Ana Ruiz" }, { id: "owner", name: "Landon Hale" }] as never));
    expect(looked.calls.at(-1)!.principals).toEqual(["owner", ANA, KEN]);
    // She leaves, then comments from her page: the host says the threads changed, and she is looked up as an author.
    act(() => result.current.seen([]));
    expect(looked.calls.at(-1)!.principals).toEqual(["owner", KEN]);
    rows = [...rows, thread("t2", [ANA])];
    await act(async () => threads.refresh());
    await waitFor(() => expect(looked.calls.at(-1)!.principals).toEqual(["owner", ANA, KEN]));
  });
});
