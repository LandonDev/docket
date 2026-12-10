// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }) }));

const lib = vi.hoisted(() => ({ held: [] as unknown[], decided: [] as unknown[], opened: [] as unknown[] }));
vi.mock("../lib/copyThere", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/copyThere")>();
  return {
    ...real,
    watchHeldCopies: () => () => undefined,
    useHeldCopies: () => lib.held,
    decideHeldCopy: async (copy: string, keep: boolean) => (lib.decided.push([copy, keep]), { path: null }),
    openOn: async (to: string, what: unknown) => (lib.opened.push([to, what]), null),
  };
});

import { registry } from "../lib/connection";
import { copyFileTo, resetCopies } from "../lib/copyThere";
import { CopyToasts, openThreadOn, pickedThere, thereSub } from "./CopyThere";

afterEach(() => {
  cleanup();
  resetCopies();
  lib.held = [];
  lib.decided = [];
  lib.opened = [];
  vi.restoreAllMocks();
  vi.mocked(toast).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.loading).mockClear();
});

const flush = () => act(async () => await new Promise((r) => setTimeout(r, 0)));

type Options = { id: string; description?: string; duration: number; action?: { label: string; onClick: () => void }; cancel?: { label: string; onClick: () => void }; dismissible?: boolean };

describe("the Open on and Copy to submenus (N6)", () => {
  it("lists each computer, disabled with its state while it cannot take work, and no row with none", () => {
    const sub = thereSub("open-on", [
      { environmentId: "env_mini", name: "Mac mini", ok: true },
      { environmentId: "env_pc", name: "Gaming PC", ok: false, reason: "Gaming PC is asleep" },
    ]);
    expect(sub).toMatchObject({
      kind: "sub",
      id: "open-on",
      label: "Open on",
      items: [
        { kind: "item", id: "open-on:env_mini", label: "Mac mini" },
        { kind: "item", id: "open-on:env_pc", label: "Gaming PC", disabled: true, reason: "Gaming PC is asleep" },
      ],
    });
    expect(thereSub("copy-to", [])).toBeNull();
    expect(pickedThere("copy-to", "copy-to:env_mini")).toBe("env_mini");
    expect(pickedThere("copy-to", "open-on:env_mini")).toBeNull();
  });
});

describe("Open on", () => {
  it("asks that computer to open the thread by its id and host, and says so", async () => {
    vi.spyOn(registry, "environment").mockReturnValue({ id: "env_mini", name: "Mac mini", routes: [], credentialRef: null } as never);
    openThreadOn("env_mini", { id: "s1", host: "env_box" });
    await flush();
    expect(lib.opened).toEqual([["env_mini", { thread: { id: "s1", host: "env_box" } }]]);
    expect(vi.mocked(toast).mock.calls.at(-1)?.[0]).toBe("Opened on Mac mini");
  });
});

describe("CopyToasts", () => {
  it("counts a copy as it goes, then says where it went with Open there", async () => {
    vi.spyOn(registry, "environment").mockReturnValue({ id: "env_mini", name: "Mac mini", routes: [], credentialRef: null } as never);
    render(<CopyToasts />);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    let pieces = 0;
    const here = { request: async <T,>(): Promise<T> => ({ data: Buffer.from("ab").toString("base64"), size: 4 }) as T };
    const there = {
      request: async <T,>(): Promise<T> => {
        pieces++;
        if (pieces === 1) return { done: false } as T;
        await gate;
        return { done: true, path: "/Users/landon/Docket/Received/deck.pdf" } as T;
      },
    };
    const run = copyFileTo("/Users/landon/deck.pdf", { environmentId: "env_mini", name: "Mac mini" }, { here, there });
    await flush();
    const [title, opts] = vi.mocked(toast.loading).mock.calls.at(-1) as [string, Options];
    expect(title).toBe("Copying deck.pdf to Mac mini");
    expect(opts.description).toBe("2 bytes of 4 bytes");
    release();
    await act(() => run);
    await flush();
    const [done, doneOpts] = vi.mocked(toast).mock.calls.at(-1) as [string, Options];
    expect(done).toBe("Copied deck.pdf to Mac mini");
    expect(doneOpts.action?.label).toBe("Open there");
    doneOpts.action!.onClick();
    expect(lib.opened).toEqual([["env_mini", { received: "/Users/landon/Docket/Received/deck.pdf" }]]);
  });

  it("says a copy onto the giver waits there, and a refusal in red", async () => {
    render(<CopyToasts />);
    const here = { request: async <T,>(): Promise<T> => ({ data: "", size: 0 }) as T };
    await act(() => copyFileTo("/a/notes.md", { environmentId: "env_giver", name: "MacBook Pro" }, { here, there: { request: async <T,>() => ({ done: true, held: true }) as T } }));
    await flush();
    expect(vi.mocked(toast).mock.calls.at(-1)?.[0]).toBe("Sent notes.md to MacBook Pro");
    await act(() => copyFileTo("/a/notes.md", { environmentId: "env_pc", name: "Purdue PC" }, { here, there: { request: () => Promise.reject(new Error("forbidden: copy.piece is not for one of his own computers there")) } }).catch(() => undefined));
    await flush();
    const [title, opts] = vi.mocked(toast.error).mock.calls.at(-1) as [string, Options];
    expect(title).toBe("Couldn't copy notes.md to Purdue PC");
    expect(opts.description).toBe("forbidden: copy.piece is not for one of his own computers there");
  });

  it("holds each copy waiting on this computer until Keep or Discard", async () => {
    vi.spyOn(registry, "environment").mockReturnValue({ id: "env_mini", name: "Mac mini", routes: [], credentialRef: null } as never);
    lib.held = [{ id: "copy-0001", name: "deck.pdf", size: 2_516_582, from: "env_mini", at: 1 }];
    render(<CopyToasts />);
    await flush();
    const [title, opts] = vi.mocked(toast).mock.calls.at(-1) as [string, Options];
    expect(title).toBe("Mac mini sent deck.pdf");
    expect(opts).toMatchObject({ description: "2.4 MB", duration: Infinity, dismissible: false, action: { label: "Keep" }, cancel: { label: "Discard" } });
    opts.action!.onClick();
    opts.cancel!.onClick();
    await flush();
    expect(lib.decided).toEqual([
      ["copy-0001", true],
      ["copy-0001", false],
    ]);
  });
});
