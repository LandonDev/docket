// @vitest-environment jsdom
/**
 * The list and its states in the Files place (docs/DESIGN.md "The Files place"), drawn from a page with no host:
 * the trail and names that are cut, a row's press, the one line over the list (an upload, a later page that did not
 * load, what a search left out), an empty folder and one that is gone, and the containers the columns and the
 * details pane each measure.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FilePage } from "@shared/contract-work-files";
import type { FileEntry, FilePlace } from "@shared/work/files";
import { tooltipChunk, warmTooltips } from "../../components/ui/tooltip";

vi.mock("../../lib/connection", async (original) => {
  const linkOf = (id: string) => ({ environmentId: id, connected: true, request: async () => ({ thumbs: [], entries: [] }), onPush: () => () => undefined, onOpen: () => () => undefined, onClose: () => () => undefined });
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf, link: linkOf, has: () => true, environment: (id: string) => ({ id, name: "The box", platform: "linux" }), environments: () => [], onLink: () => () => undefined } };
});

const { PageView } = await import("./Page");
const { keepPageLook, resetFilesStore } = await import("./store");

const at = (path: string) => ({ at: "file" as const, host: "env_box", path });
const PLACE = { id: "folder", kind: "folder", name: "Dummy Esports", host: "", env: "env_box", shared: false, can: ["move", "copy", "upload", "make"], makes: ["folder"], state: { state: "ok" }, root: at("/w") } as unknown as FilePlace;
const COPY = { place: PLACE, link: "box", host: "The box", wire: "files" as const };
const PAGE: FilePage = { at: at("/w/Events"), name: "Events" };
const TRAIL = [
  { name: "Dummy Esports", at: at("/w") },
  { name: "Events", at: at("/w/Events") },
];
const file = (name: string): FileEntry => ({ key: `file:env_box:/w/Events/${name}`, ref: at(`/w/Events/${name}`), folder: null, name, kind: "sheet", changed: 1_700_000_000_000 });
const ENTRIES = [file("Budget.xlsx"), file("Roster.xlsx")];
type Listed = Parameters<typeof PageView>[0]["listing"];
const listing = (over: Partial<NonNullable<Listed>> = {}): NonNullable<Listed> => ({ entries: ENTRIES, trail: TRAIL, loaded: true, more: false, loading: false, error: null, away: false, loadMore: () => undefined, retry: () => undefined, ...over });
const acts = (over: Record<string, unknown> = {}) =>
  ({ place: PLACE, from: COPY, tabs: true, make: async () => null, rename: async () => null, carry: () => undefined, trash: () => undefined, restore: () => undefined, purge: () => undefined, star: () => undefined, openTab: () => undefined, openApp: () => undefined, pickUpload: () => undefined, upload: () => undefined, drop: () => undefined, uploading: null, cancelUpload: () => undefined, ...over }) as never;

function draw(over: Partial<Parameters<typeof PageView>[0]> = {}) {
  const went: string[] = [];
  const view = render(
    <PageView
      page={PAGE}
      panelId="p1"
      listing={listing()}
      copy={COPY}
      from={{ workspaceId: "w1", copy: COPY }}
      trail={TRAIL}
      canBack={false}
      canForward={false}
      busy={null}
      fixes={{ busy: false, run: () => undefined }}
      onBack={() => void went.push("back")}
      onForward={() => undefined}
      onGo={(page) => void went.push(page.name)}
      onOpen={() => undefined}
      {...over}
    />,
  );
  return { ...view, went };
}
const row = (name: string): HTMLElement => document.querySelector<HTMLElement>(`[data-files-row="file:env_box:/w/Events/${name}"]`)!;

beforeEach(() => {
  localStorage.clear();
  resetFilesStore();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("cut text", () => {
  it("gives the folder's name in the trail and a row's long name their whole text in a tooltip, only while cut", async () => {
    await act(async () => {
      warmTooltips();
      await tooltipChunk.load();
    });
    draw();
    expect(document.querySelector('[data-trail-step=folder] [aria-current="location"]')!.getAttribute("data-slot")).not.toBe("tooltip-trigger");
    expect(row("Budget.xlsx").querySelector("[data-files-name]")!.getAttribute("data-slot")).not.toBe("tooltip-trigger");
    cleanup();
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    draw();
    await waitFor(() => expect(document.querySelector('[data-trail-step=folder] [aria-current="location"]')!.getAttribute("data-slot")).toBe("tooltip-trigger"));
    expect(row("Budget.xlsx").querySelector("[data-files-name]")!.getAttribute("data-slot")).toBe("tooltip-trigger");
  });
});

describe("a row", () => {
  it("hovers and presses as every hand-drawn row does, and holds `muted` while selected", () => {
    draw();
    expect(row("Budget.xlsx").className).toContain("active:bg-foreground/12");
    expect(row("Budget.xlsx").className).toContain("duration-(--dur-hover)");
    fireEvent.click(row("Budget.xlsx"));
    expect(row("Budget.xlsx").className).toContain("bg-muted");
    expect(row("Budget.xlsx").className).not.toContain("active:bg-foreground/12");
  });
});

describe("the line over the list", () => {
  it("says an upload's place among many and how far with a comma, never a middle dot", () => {
    draw({ acts: acts({ uploading: { name: "Poster.png", index: 0, count: 3, sent: 45, total: 100 } }) });
    expect(document.querySelector("[data-files-upload]")!.textContent).toContain("1 of 3, 45%");
    expect(document.querySelector("[data-files-upload]")!.textContent).not.toContain("·");
  });

  it("keeps the rows when a later page fails, says so with Retry, and Retry asks that page again", () => {
    const more = vi.fn();
    const top = vi.fn();
    draw({ listing: listing({ more: true, error: "Permission denied.", lostPage: true, loadMore: more, retry: top }) });
    expect(screen.getByText("Budget.xlsx")).toBeTruthy();
    const line = document.querySelector<HTMLElement>("[data-view-state]")!;
    expect(line.textContent).toContain("The rest did not load");
    expect(line.textContent).toContain("Permission denied.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(more).toHaveBeenCalledTimes(1);
    expect(top).not.toHaveBeenCalled();
  });

  it("says a machine did not answer once, and what is still shown, never the same words again", () => {
    const asOf = new Date(2026, 10, 24, 13, 40).getTime();
    draw({ listing: listing({ error: "The box did not answer. Try again once it is connected.", away: true, asOf }) });
    const line = document.querySelector<HTMLElement>("[data-view-state]")!;
    expect(line.textContent).toContain("did not answer");
    expect(line.textContent).toContain("This is the list from 1:40 PM.");
    expect(line.textContent!.match(/did not answer/g)).toHaveLength(1);
    expect(screen.getByText("Budget.xlsx")).toBeTruthy();
  });

  it("draws a note with nothing to do muted, as a fact about the list, not a heading", () => {
    draw({ results: true, copy: null, acts: null, listing: listing({ unsearched: ["Purdue laptop"] }) });
    const title = screen.getByText("Folders on Purdue laptop were not searched");
    expect(title.className).toContain("text-muted-foreground");
    expect(title.className).not.toContain("font-medium");
  });

  it("says what a search left out with Retry, whether or not anything came back", () => {
    const retry = vi.fn();
    draw({ results: true, copy: null, acts: null, listing: listing({ asleep: ["The Windows VM"], retry }) });
    const line = document.querySelector<HTMLElement>("[data-files-note]")!;
    expect(line.textContent).toContain("The Windows VM is asleep");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
    cleanup();
    draw({ results: true, copy: null, acts: null, listing: listing({ entries: [], incomplete: true, retry }) });
    expect(screen.getByText("Nothing found")).toBeTruthy();
    expect(screen.getByText("Not every place was searched.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(2);
  });
});

describe("the states", () => {
  it("says an empty folder in one line, even where the place makes things and takes uploads", () => {
    draw({ acts: acts(), listing: listing({ entries: [] }) });
    expect(screen.getByText("This folder is empty")).toBeTruthy();
    expect(screen.queryByText(/Drop files here/)).toBeNull();
  });

  it("offers the folder above in Retry's place when the folder is gone, and Retry when it only did not load", () => {
    const { went } = draw({ listing: listing({ entries: [], error: "That folder is not there any more." }) });
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Dummy Esports" }));
    expect(went).toEqual(["Dummy Esports"]);
    cleanup();
    const retry = vi.fn();
    draw({ listing: listing({ entries: [], error: "The box did not answer. Try again once it is connected.", retry }) });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("offers no Retry under a refusal, which Retry could not fix: the folder above, else nothing", () => {
    const { went } = draw({ listing: listing({ entries: [], error: "You may not read that folder." }) });
    expect(screen.getByText("You may not read that folder.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Dummy Esports" }));
    expect(went).toEqual(["Dummy Esports"]);
    cleanup();
    draw({ trail: [], canBack: false, listing: listing({ entries: [], error: "Permission denied." }) });
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByText("Permission denied.")).toBeTruthy();
  });
});

describe("a row being opened", () => {
  /** Council round 6 (Sol P2): the progress beside the name took its whole width in a narrow list and pushed the name out. */
  /** Council round 1 of the files pass (Opus 15): cut beside the name it read "Dow…", while By beside it had 160px. */
  /** Polish 2 council round 1 (R1-C1): in a 480–640px list it had Changed's 128px alone ("Opening… 8.0 o…"); By's room is its too. */
  it("says its words where who and when stand, whole; under 360px of list only the spinner stays by the name, the words read out", () => {
    const key = "file:env_box:/w/Events/Budget.xlsx";
    draw({ busy: new Map([[key, { word: "Opening… 8.0 of 20 MB" }]]) });
    const busy = row("Budget.xlsx").querySelector<HTMLElement>("[data-files-busy]")!;
    expect(busy.className.split(" ")).toEqual(expect.arrayContaining(["hidden", "w-32", "@[360px]/files-list:flex", "@[480px]/files-list:w-66", "@[640px]/files-list:w-74"]));
    expect(busy.querySelector('[data-slot="spinner"]')).not.toBeNull();
    expect(busy.querySelector("[data-row-words]")!.textContent).toBe("Opening… 8.0 of 20 MB");
    // Who and when give it their room while it lasts.
    expect(row("Budget.xlsx").textContent).not.toContain("Nov");
    // Narrow: the spinner by the name, which keeps first claim; the words in the row for a reader, at no width.
    const narrow = row("Budget.xlsx").querySelector<HTMLElement>("[data-files-busy-narrow]")!;
    expect(narrow.className.split(" ")).toEqual(expect.arrayContaining(["shrink-[999]", "@[360px]/files-list:hidden"]));
    expect(narrow.querySelector('[data-slot="spinner"]')).not.toBeNull();
    expect(narrow.querySelector("[data-row-words]")!.className.split(" ")).toContain("max-w-0");
  });
});

describe("rows his acts are changing", () => {
  it("each keep their own spinner and word, and a rename shows the name he typed until the answer", () => {
    const at = (name: string): string => `file:env_box:/w/Events/${name}`;
    draw({
      busy: new Map([
        [at("Budget.xlsx"), { word: "Renaming…", name: "Budget 2027.xlsx" }],
        [at("Roster.xlsx"), { word: "Downloading… 2.1 of 8.4 MB" }],
      ]),
    });
    const renamed = document.querySelector<HTMLElement>(`[data-files-row="${at("Budget.xlsx")}"]`)!;
    expect(renamed.querySelector("[data-files-name]")!.textContent).toBe("Budget 2027.xlsx");
    expect(renamed.querySelector("[data-files-busy]")!.textContent).toContain("Renaming…");
    expect(renamed.querySelector('[data-files-busy] [data-slot="spinner"]')).not.toBeNull();
    // A second act at once does not take the first one's words.
    expect(row("Roster.xlsx").querySelector("[data-files-busy]")!.textContent).toContain("Downloading… 2.1 of 8.4 MB");
  });
});

describe("a list of files from many places", () => {
  /** The live walk (S9): a 1,024px window's search list is about 540px, and two results named alike lost the one fact between them. */
  it("names Where in its second column, which stays to 480px of list, 128px wide under 640px", () => {
    keepPageLook(PAGE.at, {});
    const where = { place: "Esports Staff", name: "Events", trail: [] };
    draw({ listing: listing({ entries: ENTRIES.map((e) => ({ ...e, where })) }) });
    const list = document.querySelector<HTMLElement>("[data-files-list]")!;
    expect(list.parentElement!.hasAttribute("data-files-where")).toBe(true);
    const head = [...document.querySelectorAll('[role="columnheader"]')].find((el) => el.textContent === "Where")!;
    expect(head.className.split(" ")).toEqual(expect.arrayContaining(["@[480px]/files-list:in-data-[files-where]:block", "@max-[640px]/files-list:in-data-[files-where]:w-32"]));
  });
});

describe("a row's name and its state", () => {
  /** Round 2 R1-O1: "Sponsor list 2026.xlsx 3 suggestions" set the 12px state after the 13px name on its line. */
  it("stacks a state in words under the name on its edge, 20px over 16px; a state's glyph stays beside the name", () => {
    const entries = [{ ...file("Budget.xlsx"), state: { is: "suggestions" as const, count: 3 } }, { ...file("Roster.xlsx"), state: { is: "cloud" as const } }];
    draw({ listing: listing({ entries }) });
    const name = row("Budget.xlsx").querySelector<HTMLElement>("[data-files-name]")!;
    const nameLine = name.parentElement!;
    expect(nameLine.className.split(" ")).toEqual(expect.arrayContaining(["h-5", "leading-5"]));
    expect(nameLine.className).not.toContain("flex-wrap");
    // The words are not on the name's line: they stand on their own line under it, in the same column.
    expect(nameLine.textContent).toBe("Budget.xlsx");
    const under = row("Budget.xlsx").querySelector<HTMLElement>("[data-files-state]")!;
    expect(under.parentElement).toBe(nameLine.parentElement);
    expect(nameLine.parentElement!.className.split(" ")).toEqual(expect.arrayContaining(["flex-col", "justify-center"]));
    expect(under.className.split(" ")).toEqual(expect.arrayContaining(["h-4", "leading-4", "@[360px]/files-list:flex"]));
    expect(under.textContent).toBe("3 suggestions");
    // A glyph keeps the name's line, and no line is drawn under it.
    expect(row("Roster.xlsx").querySelector("[data-files-name]")!.parentElement!.querySelector('[aria-label="In the cloud"]')).not.toBeNull();
    expect(row("Roster.xlsx").querySelector("[data-files-state]")).toBeNull();
  });

  /** Round 3 R3-O1: in 36px a state sat as close to the next row's name as to its own, and the glyph between the lines. */
  it("makes a row with a state line two lines, 44px, its glyph and columns on the name's line; other rows keep 36px", () => {
    const entries = [{ ...file("Budget.xlsx"), state: { is: "suggestions" as const, count: 3 } }, file("Roster.xlsx")];
    draw({ listing: listing({ entries }) });
    const stated = row("Budget.xlsx");
    expect(stated.hasAttribute("data-files-two-line")).toBe(true);
    expect(stated.style.height).toBe("");
    // One line under 360px of list, where the words go from sight; 44px past it, top-aligned with 4px over and under.
    expect(stated.className.split(" ")).toEqual(expect.arrayContaining(["h-9", "items-center", "@[360px]/files-list:h-11", "@[360px]/files-list:items-start", "@[360px]/files-list:py-1"]));
    expect(stated.querySelector("[data-kind-glyph]")!.getAttribute("class")).toContain("@[360px]/files-list:mt-0.5");
    // The date stands on the name's 20px line.
    expect([...stated.children].at(-1)!.className.split(" ")).toContain("leading-5");
    const plain = row("Roster.xlsx");
    expect(plain.hasAttribute("data-files-two-line")).toBe(false);
    expect(plain.style.height).toBe("36px");
    expect(plain.className.split(" ")).toContain("items-center");
  });

  it("keeps a compact row one 28px line though it has a state", () => {
    keepPageLook(PAGE.at, { compact: true });
    draw({ listing: listing({ entries: [{ ...file("Budget.xlsx"), state: { is: "suggestions" as const, count: 3 } }] }) });
    expect(row("Budget.xlsx").hasAttribute("data-files-two-line")).toBe(false);
    expect(row("Budget.xlsx").style.height).toBe("28px");
  });

  it("in a compact row keeps the words out of sight, read out and in the name's tooltip", async () => {
    await act(async () => {
      warmTooltips();
      await tooltipChunk.load();
    });
    keepPageLook(PAGE.at, { compact: true });
    draw({ listing: listing({ entries: [{ ...file("Budget.xlsx"), state: { is: "present" as const, who: "Dana" } }] }) });
    const under = row("Budget.xlsx").querySelector<HTMLElement>("[data-files-state]")!;
    expect(under.className.split(" ")).toContain("sr-only");
    expect(under.className).not.toContain("not-sr-only");
    expect(under.textContent).toBe("Dana is in it");
    // The name is a tooltip's trigger though it is not cut: its tooltip says the words under the name.
    expect(row("Budget.xlsx").querySelector("[data-files-name]")!.getAttribute("data-slot")).toBe("tooltip-trigger");
  });
});

describe("a row's state in words", () => {
  /** Council round 7 (both seats, Files 1): "3 suggestions" and "<Name> is in it" were shrink-0 and pushed the name out of a narrow list. */
  it.each([
    [{ is: "suggestions", count: 3 }, "3 suggestions"],
    [{ is: "present", who: "Sam Ortiz" }, "Sam Ortiz is in it"],
  ] as const)("gives way to the name, its words whole in the row: %o", async (state, words) => {
    const { RowState } = await import("./rowParts");
    const { container } = render(<RowState entry={{ ...file("Budget.xlsx"), state } as never} />);
    const outer = container.firstElementChild as HTMLElement;
    expect(outer.className).toContain("min-w-0");
    expect(outer.className).toContain("shrink-[999]");
    expect(outer.className).not.toContain("shrink-0");
    expect(outer.querySelector("[data-row-words]")!.textContent).toBe(words);
  });
});

describe("the list's columns", () => {
  it("leave by the width of the list itself, so a details pane beside it narrows them; the pane keeps the page's own width", () => {
    keepPageLook(PAGE.at, { details: true });
    draw();
    const list = document.querySelector<HTMLElement>("[data-files-list]")!;
    // The list's own wrapper is the container its columns measure; the body is another, for the pane.
    expect(list.parentElement!.className).toContain("@container/files-list");
    expect(document.querySelector("[data-files-body]")!.className).toContain("@container/files-body");
    expect(document.querySelector("[data-files-body]")!.className).not.toContain("@container/files-list");
    expect(document.querySelector("[data-files-details]")!.className).toContain("@[640px]/files-body:block");
    // Who changed it folds under 640px of list (a window of 1,024px): the names keep their endings first. Where a file
    // lives (a search, a lens) is the list's second fact there and stays to 480px.
    const by = [...document.querySelectorAll('[role="columnheader"]')].find((el) => el.textContent === "Last change by")!;
    expect(by.className.split(" ")).toEqual(expect.arrayContaining(["hidden", "w-40", "@[640px]/files-list:block", "@[480px]/files-list:in-data-[files-where]:block"]));
    expect(list.parentElement!.hasAttribute("data-files-where")).toBe(false);
  });
});

describe("Move to…", () => {
  it("asks the host for folders alone, a page at a time, so a folder past the first page can be picked; a team stands over its channels, as in the sidebar", async () => {
    const { MoveDialog } = await import("./MoveDialog");
    const { listingSeams } = await import("./store");
    const asked: { folders: boolean; cursor?: string }[] = [];
    const folder = (name: string): FileEntry => ({ key: `file:env_box:/w/${name}`, ref: null, folder: at(`/w/${name}`), name, kind: "folder" });
    listingSeams.fetch = async (from, _at, _sort, cursor) => {
      asked.push({ folders: !!from.foldersOnly, ...(cursor ? { cursor } : {}) });
      return cursor ? { entries: [folder("Zed")] } : { entries: [folder("Archive")], next: "c1", trail: [{ name: "Dummy Esports", at: at("/w") }] };
    };
    try {
      const general = { ...COPY, place: { ...PLACE, id: "b1", kind: "teams", name: "General", root: at("/cloud/General") } };
      const row = { key: "general", name: "General", group: "Esports Staff", kind: "teams", copies: [general] };
      const sidebar = { folder: COPY, rows: [row], places: [{ is: "team", name: "Esports Staff", rows: [row] }] } as never;
      render(<MoveDialog verb="move" entries={[file("Budget.xlsx")]} from={COPY} start={{ at: at("/w"), name: "Dummy Esports" }} sidebar={sidebar} workspace={{ id: "w1", name: "Dummy Esports" }} onPick={async () => true} onClose={() => undefined} />);
      await waitFor(() => expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Archive", "Zed"]));
      expect(asked).toEqual([{ folders: true }, { folders: true, cursor: "c1" }]);
      fireEvent.click(screen.getByRole("button", { name: "Places" }));
      expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Dummy Esports", "General"]);
      // The team is a heading row over its channel, one level in, with the sidebar's glyphs.
      expect(screen.getByRole("presentation").textContent).toBe("Esports Staff");
      // The button's own icon inset must not win over the level: its `has-[>svg:first-child]` inset is the level's too.
      expect(screen.getByRole("option", { name: "General" }).className.split(" ")).toEqual(expect.arrayContaining(["ps-6", "has-[>svg:first-child]:ps-6"]));
      expect(screen.getByRole("option", { name: "General" }).className.split(" ")).not.toContain("has-[>svg:first-child]:ps-2");
    } finally {
      delete listingSeams.fetch;
    }
  });
});

describe("Move to…'s later page that did not load", () => {
  it("keeps the folders and the failure with its Retry spinning until the rest lands", async () => {
    const { MoveDialog } = await import("./MoveDialog");
    const { listingSeams } = await import("./store");
    const folder = (name: string): FileEntry => ({ key: `file:env_box:/w/${name}`, ref: null, folder: at(`/w/${name}`), name, kind: "folder" });
    let rest!: (page: { entries: FileEntry[] }) => void;
    const pages: (() => Promise<{ entries: FileEntry[]; next?: string; trail?: { name: string; at: ReturnType<typeof at> }[] }>)[] = [
      async () => ({ entries: [folder("Archive")], next: "c1", trail: [{ name: "Dummy Esports", at: at("/w") }] }),
      async () => {
        throw new Error("The box did not answer.");
      },
      () => new Promise((resolve) => (rest = resolve)),
    ];
    listingSeams.fetch = async () => pages.shift()!();
    try {
      render(<MoveDialog verb="move" entries={[file("Budget.xlsx")]} from={COPY} start={{ at: at("/w"), name: "Dummy Esports" }} sidebar={{ folder: COPY, rows: [], places: [] } as never} workspace={{ id: "w1", name: "Dummy Esports" }} onPick={async () => true} onClose={() => undefined} />);
      await waitFor(() => expect(screen.getByText("The rest did not load.")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(screen.getByText("The rest did not load.")).toBeTruthy();
      const retry = screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement;
      expect(retry.disabled).toBe(true);
      expect(retry.querySelector("[data-busy]")).not.toBeNull();
      await act(async () => rest({ entries: [folder("Zed")] }));
      await waitFor(() => expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Archive", "Zed"]));
      expect(screen.queryByText("The rest did not load.")).toBeNull();
    } finally {
      delete listingSeams.fetch;
    }
  });
});

describe("Move to… across computers", () => {
  it("leaves Copy Here off in a folder on another computer, with the reason, and says why a press that fails carried nothing", async () => {
    const { MoveDialog } = await import("./MoveDialog");
    const { listingSeams } = await import("./store");
    listingSeams.fetch = async () => ({ entries: [] });
    try {
      const mac = { place: { ...PLACE, id: "mac", name: "Documents", host: "MacBook", env: "env_mac", root: { at: "file" as const, host: "env_mac", path: "/Users/l/Documents" } }, link: "mac", host: "MacBook", wire: "files" as const };
      const row = { key: "docs", name: "Documents", group: "", kind: "onedrive", copies: [mac] };
      const sidebar = { folder: COPY, rows: [row], places: [{ is: "place", row }] } as never;
      let fail!: (why: string) => void;
      const onPick = vi.fn(async (_to: unknown, said: (why: string) => void) => ((fail = said), false));
      render(<MoveDialog verb="copy" entries={[file("Budget.xlsx")]} from={COPY} start={{ at: at("/w"), name: "Dummy Esports" }} sidebar={sidebar} workspace={{ id: "w1", name: "Dummy Esports" }} onPick={onPick} onClose={() => undefined} />);
      fireEvent.click(screen.getByRole("button", { name: "Places" }));
      fireEvent.click(screen.getByRole("option", { name: "Documents" }));
      expect((screen.getByRole("button", { name: "Copy Here" }) as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByText("Copy between computers is not available yet.")).toBeTruthy();
      // On its own computer the press goes; one that carries nothing says why in the same line.
      fireEvent.click(screen.getByRole("button", { name: "Places" }));
      fireEvent.click(screen.getByRole("option", { name: "Dummy Esports" }));
      fireEvent.click(screen.getByRole("button", { name: "Copy Here" }));
      await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
      act(() => fail("The disk on the box is full."));
      expect(await screen.findByText("The disk on the box is full.")).toBeTruthy();
    } finally {
      delete listingSeams.fetch;
    }
  });
});

describe("Home", () => {
  it("shows each file once, in the first list it belongs to, and a row being opened says so with the list's spinner and word", async () => {
    const { HomePage } = await import("./Home");
    const held = { ...file("Sponsor list.xlsx"), held: { id: "h1", verb: "rename" as const } };
    const starred = { ...file("Ballroom contract.pdf"), kind: "pdf" as const };
    const home = { waiting: [held], starred: [starred, file("Sponsor list.xlsx")], recent: [file("Sponsor list.xlsx"), file("Ballroom contract.pdf"), file("Budget.xlsx")] };
    render(<HomePage panelId="p1" home={home} error={null} busy={new Map([[file("Budget.xlsx").key, { word: "Opening…" }]])} bar={null} onRetry={() => undefined} onOpen={() => undefined} />);
    const names = (list: string): string[] => [...screen.getByRole("region", { name: list }).querySelectorAll("[data-files-home-row]")].map((r) => r.querySelector("span.truncate")!.textContent ?? "");
    expect(names("Waiting on you")).toEqual(["Sponsor list.xlsx"]);
    expect(names("Starred")).toEqual(["Ballroom contract.pdf"]);
    expect(names("Recent")).toEqual(["Budget.xlsx"]);
    const opening = document.querySelector<HTMLElement>(`[data-files-home-row="${file("Budget.xlsx").key}"]`)!;
    expect(opening.textContent).toContain("Opening…");
    // Council round 7 (both seats, Files 2): the state gives way before the name, as in the folder's list.
    const busy = opening.querySelector<HTMLElement>("[data-files-busy]")!;
    expect(busy.querySelector('[data-slot="spinner"]')).not.toBeNull();
    expect(busy.className).toContain("shrink-[999]");
    expect(busy.className).not.toContain("shrink-0");
    // The name over its state, both on one left edge (round 2 R1-O1): the state is not on the name's line.
    const name = opening.querySelector("span.truncate")!;
    expect(name.parentElement!.className.split(" ")).toEqual(expect.arrayContaining(["h-5", "leading-5"]));
    expect(name.parentElement!.textContent).toBe("Budget.xlsx");
    expect(name.parentElement!.parentElement!.className.split(" ")).toEqual(expect.arrayContaining(["flex-col", "justify-center"]));
    const heldRow = document.querySelector(`[data-files-home-row="${held.key}"]`)!;
    const plainRow = document.querySelector(`[data-files-home-row="${starred.key}"]`)!;
    expect(heldRow.querySelector("[data-files-state]")!.textContent).toBe("Rename waits for you");
    // Every row's date goes whole under 360px, as Changed does in the folder's list.
    const date = (row: Element): string[] => [...row.querySelectorAll("span")].at(-1)!.className.split(" ");
    for (const row of [opening, heldRow, plainRow]) expect(date(row)).toEqual(expect.arrayContaining(["hidden", "@[360px]/files-home:block"]));
    // Under 360px of Home a state's words go whole, no stub; they stay in the row's text (Files 2).
    for (const row of [opening, heldRow]) {
      const under = row.querySelector<HTMLElement>("[data-files-state]")!;
      expect(under.className.split(" ")).toEqual(expect.arrayContaining(["sr-only", "@[360px]/files-home:not-sr-only", "@[360px]/files-home:flex"]));
    }
  });
});

describe("Home, a row with a state line", () => {
  /** Round 3 R3-O1: "Waiting on you" was one undivided block of 36px rows, each state as close to the next name as to its own. */
  it("is two lines, 44px, its glyph and date on the name's line; a row with no state keeps 36px", async () => {
    const { HomePage } = await import("./Home");
    const held = { ...file("Sponsor list.xlsx"), held: { id: "h1", verb: "rename" as const } };
    render(<HomePage panelId="p1" home={{ waiting: [held], starred: [], recent: [file("Budget.xlsx")] }} error={null} busy={null} bar={null} onRetry={() => undefined} onOpen={() => undefined} />);
    const stated = document.querySelector<HTMLElement>(`[data-files-home-row="${held.key}"]`)!;
    const plain = document.querySelector<HTMLElement>(`[data-files-home-row="${file("Budget.xlsx").key}"]`)!;
    expect(stated.hasAttribute("data-files-two-line")).toBe(true);
    expect(stated.className.split(" ")).toEqual(expect.arrayContaining(["h-9", "@[360px]/files-home:h-11", "@[360px]/files-home:items-start", "@[360px]/files-home:py-1"]));
    expect(stated.querySelector("[data-kind-glyph]")!.getAttribute("class")).toContain("@[360px]/files-home:mt-0.5");
    expect([...stated.querySelectorAll("span")].at(-1)!.className.split(" ")).toContain("leading-5");
    expect(plain.hasAttribute("data-files-two-line")).toBe(false);
    expect(plain.className).not.toContain("h-11");
  });
});

describe("Home, a closed copy his file did not take", () => {
  it("says Not saved in the warning tone, and its press opens the file, whose copy comes back with its own Retry", async () => {
    const { HomePage } = await import("./Home");
    const unsent = { ...file("Roster.txt"), unsent: "refused" as const };
    const onOpen = vi.fn();
    render(<HomePage panelId="p1" home={{ waiting: [unsent], starred: [], recent: [] }} error={null} busy={null} bar={null} onRetry={() => undefined} onOpen={onOpen} />);
    const row = document.querySelector<HTMLElement>(`[data-files-home-row="${unsent.key}"]`)!;
    expect(row.textContent).toContain("Not saved");
    fireEvent.click(row);
    expect(onOpen).toHaveBeenCalledWith(unsent);
  });
});

describe("Home, where a file lives", () => {
  it("is one 160px column on every row, so each row's place starts at one x", async () => {
    const { HomePage } = await import("./Home");
    const where = (name: string, w: string) => ({ ...file(name), where: { place: "Esports Staff", name: w, trail: [] } });
    render(<HomePage panelId="p1" home={{ waiting: [], starred: [], recent: [where("Budget.xlsx", "Events"), where("A much longer sponsor list name.xlsx", "General")] }} error={null} busy={null} bar={null} onRetry={() => undefined} onOpen={() => undefined} />);
    const cols = [...document.querySelectorAll<HTMLElement>("[data-files-home-where]")];
    expect(cols).toHaveLength(2);
    // It folds under 640px of Home, as By does in the list, before a state beside a name would go.
    for (const col of cols) expect(col.className.split(" ")).toEqual(expect.arrayContaining(["w-40", "shrink-0", "truncate", "hidden", "@[640px]/files-home:block"]));
    for (const col of cols) expect(col.className).not.toContain("max-w-[30%]");
  });
});

describe("Home, a row's state", () => {
  it("goes from sight whole under 360px of Home, as the folder's list does its own", async () => {
    const { HomePage } = await import("./Home");
    const suggested = { ...file("Budget.xlsx"), state: { is: "suggestions" as const, count: 3 } };
    render(<HomePage panelId="p1" home={{ waiting: [], starred: [], recent: [suggested] }} error={null} busy={null} bar={null} onRetry={() => undefined} onOpen={() => undefined} />);
    const row = document.querySelector(`[data-files-home-row="${suggested.key}"]`)!;
    const under = row.querySelector<HTMLElement>("[data-files-state]")!;
    expect(under.textContent).toBe("3 suggestions");
    expect(under.className.split(" ")).toEqual(expect.arrayContaining(["sr-only", "@[360px]/files-home:not-sr-only"]));
  });
});

describe("a folder's pages", () => {
  it("keeps a later page's failure with the rows above it and its cursor, and asks that page again; keeps what a search left out", async () => {
    const { useListing, listingSeams } = await import("./store");
    const { renderHook } = await import("@testing-library/react");
    let fail = true;
    const asked: (string | undefined)[] = [];
    listingSeams.fetch = async (from, _at, _sort, cursor) => {
      asked.push(cursor);
      if (from.search) return { entries: [file("Budget.xlsx")], more: true, asleep: ["The Windows VM"] };
      if (!cursor) return { entries: [file("Budget.xlsx")], next: "c1", trail: TRAIL };
      if (fail) throw new Error("Permission denied.");
      return { entries: [file("Roster.xlsx")] };
    };
    try {
      const { result } = renderHook(() => useListing({ workspaceId: "w1", copy: COPY }, PAGE.at));
      await waitFor(() => expect(result.current.loaded).toBe(true));
      await act(async () => result.current.loadMore());
      await waitFor(() => expect(result.current.error).toBe("Permission denied."));
      expect(result.current).toMatchObject({ lostPage: true, more: true });
      expect(result.current.entries.map((e) => e.name)).toEqual(["Budget.xlsx"]);
      fail = false;
      await act(async () => result.current.loadMore());
      await waitFor(() => expect(result.current.entries.map((e) => e.name)).toEqual(["Budget.xlsx", "Roster.xlsx"]));
      expect(asked).toEqual([undefined, "c1", "c1"]);
      expect(result.current.error).toBeNull();
      expect(result.current.lostPage).toBeFalsy();
      const search = renderHook(() => useListing({ workspaceId: "w1", copy: COPY, search: { query: "budget" } }, { at: "place", id: "search" }));
      await waitFor(() => expect(search.result.current).toMatchObject({ loaded: true, incomplete: true, asleep: ["The Windows VM"] }));
    } finally {
      delete listingSeams.fetch;
    }
  });

  it("joins his desktops' rows to a search below the host's once they are drawn: one row a file, none moved, and names the desktops not searched", async () => {
    const { useListing, listingSeams } = await import("./store");
    const { renderHook } = await import("@testing-library/react");
    const LIB = { ...PLACE, id: "m1", kind: "teams", name: "General", key: "general", env: "env_mac", root: { at: "file", host: "env_mac", path: "/T/General" } } as unknown as FilePlace;
    const LIB_COPY = { place: LIB, link: "local", host: "MacBook", wire: "files" as const };
    const mine = (name: string, changed: number): FileEntry => ({ key: `lib:general:${name}`, ref: { at: "file", host: "env_mac", path: `/T/General/${name}` }, folder: null, name, kind: "document", changed, shared: true });
    const hit = (name: string, modified: number) => ({ name, path: `/T/General/${name}`, library: "mac~1", kind: "document" as const, size: 1, modified, local: true, by: null });
    const asked: string[] = [];
    let land: () => void = () => undefined;
    listingSeams.fetch = async () => ({ entries: [file("Budget.xlsx"), mine("Plan.docx", 1_600_000_000_000)] });
    listingSeams.desk = (link, query) => {
      asked.push(`${link} ${query}`);
      if (link === "pc") return Promise.reject(new Error("not connected"));
      return new Promise((done) => (land = () => done({ entries: [hit("Plan.docx", 1_600_000_000_000), hit("Roster.docx", 1_650_000_000_000)] })));
    };
    const desks = {
      find: async () => ({ linked: [{ link: "local", host: "env_mac", name: "MacBook", workspaceId: "w1" }, { link: "pc", host: "env_pc", name: "Desk PC", workspaceId: "w1" }], far: ["Purdue laptop"] }),
      placeOf: (link: string) => (link === "local" ? LIB_COPY : null),
      libraries: (link: string) => (link === "local" ? ["General"] : ["Esports"]),
    };
    try {
      // A folder's page asks no desktop.
      const folder = renderHook(() => useListing({ workspaceId: "w1", copy: COPY }, PAGE.at));
      await waitFor(() => expect(folder.result.current.loaded).toBe(true));
      expect(asked).toEqual([]);
      const { result } = renderHook(() => useListing({ workspaceId: "w1", copy: COPY, search: { query: "o", desks } }, { at: "place", id: "search" }));
      // The host's rows first, while the desktops still walk.
      await waitFor(() => expect(result.current).toMatchObject({ loaded: true, searching: true }));
      expect(result.current.entries.map((e) => e.name)).toEqual(["Budget.xlsx", "Plan.docx"]);
      // The page's line names the desktops still searching.
      await waitFor(() => expect(result.current.pending).toEqual(["MacBook", "Desk PC"]));
      await act(async () => land());
      await waitFor(() => expect(result.current.searching).toBe(false));
      // The rows shown keep their places; the desktop's new row joins below them.
      expect(result.current.entries.map((e) => e.name)).toEqual(["Budget.xlsx", "Plan.docx", "Roster.docx"]);
      expect(result.current.pending).toBeUndefined();
      expect(result.current.entries.find((e) => e.name === "Roster.docx")?.where).toEqual({ place: "m1", name: "General", trail: [] });
      expect(result.current).toMatchObject({ unsearched: ["Purdue laptop", "Desk PC"], incomplete: true });
      // The desktop that answered walked its libraries' names alone, and the gap line says so; one that did not is unsearched.
      expect(result.current.byName).toEqual(["General"]);
      expect(asked.sort()).toEqual(["local o", "pc o"]);
    } finally {
      delete listingSeams.fetch;
      delete listingSeams.desk;
    }
  });

  it("takes the host's search in parts: the rest asked until no place is pending, each part below the rows shown, his desktops asked once", async () => {
    const { useListing, listingSeams } = await import("./store");
    const { renderHook } = await import("@testing-library/react");
    const seen: (number | undefined)[] = [];
    const asked: string[] = [];
    let rest: () => void = () => undefined;
    listingSeams.fetch = async (_from, _at, _sort, _cursor, _wake, s) => {
      seen.push(s);
      if (!s) return { entries: [file("Budget.xlsx")], pending: ["LifeOS", "the Windows VM"], parts: 3 };
      // The newer row comes first in the host's order: it joins below, so the row shown does not move.
      return new Promise((done) => (rest = () => done({ entries: [file("Roster.xlsx"), file("Budget.xlsx")], parts: 5 })));
    };
    listingSeams.desk = async (link) => (asked.push(link), { entries: [] });
    const desks = { find: async () => ({ linked: [{ link: "local", host: "env_mac", name: "MacBook", workspaceId: "w1" }], far: [] }), placeOf: () => null };
    try {
      const { result } = renderHook(() => useListing({ workspaceId: "w1", copy: COPY, search: { query: "o", desks } }, { at: "place", id: "search" }));
      await waitFor(() => expect(result.current.pending).toEqual(["LifeOS", "the Windows VM"]));
      expect(result.current.entries.map((e) => e.name)).toEqual(["Budget.xlsx"]);
      await act(async () => rest());
      await waitFor(() => expect(result.current.pending).toBeUndefined());
      expect(result.current.entries.map((e) => e.name)).toEqual(["Budget.xlsx", "Roster.xlsx"]);
      expect(seen).toEqual([0, 3]);
      expect(asked).toEqual(["local"]);
    } finally {
      delete listingSeams.fetch;
      delete listingSeams.desk;
    }
  });

  it("says on its line which places a search still waits on, busy and with nothing to press, over the rows it has", () => {
    draw({ results: true, listing: listing({ pending: ["LifeOS", "the Windows VM"] }) });
    const line = document.querySelector("[data-files-note]")!;
    expect(line.textContent).toBe("Searching LifeOS and the Windows VM");
    expect(line.getAttribute("aria-busy")).toBe("true");
    expect(line.querySelector("button")).toBeNull();
    expect(row("Budget.xlsx")).not.toBeNull();
    // No second word for it at the list's foot.
    expect(document.body.textContent).not.toContain("Loading more");
  });

  /** Polish 2 council round 1 (R1-C5): "Searched by name only: General a…" had no way to read the rest. */
  it("gives the line's words their whole text in a tooltip while they are cut", async () => {
    await act(async () => {
      warmTooltips();
      await tooltipChunk.load();
    });
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    draw({ results: true, listing: listing({ pending: ["LifeOS", "General and the Windows VM"] }) });
    await waitFor(() => expect(document.querySelector("[data-files-note] > span.truncate")!.getAttribute("data-slot")).toBe("tooltip-trigger"));
  });
});
