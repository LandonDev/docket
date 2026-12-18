// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatShotLine } from "@shared/computer/tools";
import type { Block } from "../../lib/session";

const { fileMedia, mediaRange, openLightbox, hostState } = vi.hoisted(() => ({
  fileMedia: vi.fn(),
  mediaRange: vi.fn(),
  openLightbox: vi.fn(),
  hostState: vi.fn((_id: string): unknown => null),
}));
vi.mock("../../lib/fs", () => ({ fileMedia, mediaRange }));
vi.mock("../../lib/hostState", () => ({ useHostState: (id: string) => hostState(id) }));
vi.mock("../../chrome/lightboxStore", () => ({ openLightbox }));
vi.mock("./ToolCall", () => ({ ToolCall: ({ block }: { block: Block }) => <div data-slot="tool-line">{block.tool?.name}</div> }));

import { registry } from "../../lib/connection";
import { forgetFarMedia } from "../../lib/farMedia";
import { ComputerShotRow, pictureGoneText } from "./ComputerShotRow";

afterEach(() => {
  cleanup();
  forgetFarMedia();
  hostState.mockImplementation(() => null);
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const shot = (n: number, width = 1280, height = 800) => ({ path: `/w/.temp-code/attachments/s1/computer/000${n}.jpg`, width, height });
const block = (shots: { path: string; width: number; height: number }[]): Block => ({
  id: "b1",
  role: "tool",
  text: "computer",
  tool: {
    callId: "c1",
    name: "mcp__app__computer_batch",
    status: "completed",
    input: { app: "TextEdit", actions: shots.map(() => ({ action: "screenshot" })) },
    detail: [...shots.map(() => "screenshot"), ...shots.map((s, i) => formatShotLine(i + 1, i + 1, s, true)), "", 'app "TextEdit" · window "Untitled" · 1280×800'].join("\n"),
  },
});
const media = (path: string) => ({ kind: "image", mime: "image/jpeg", size: 10, url: `tempcode-asset://file/${path.slice(-8)}?v=1` });
const flush = () => act(async () => {});

describe("ComputerShotRow", () => {
  it("draws the call's line, then its picture 8px under it, its shape set before a byte arrives", () => {
    fileMedia.mockReturnValue(new Promise(() => {}));
    render(<ComputerShotRow block={block([shot(1)])} host="local" />);
    expect(document.querySelector('[data-slot="tool-line"]')).toBeTruthy();
    const picture = screen.getByRole("button", { name: "Screenshot of TextEdit" });
    expect(picture.parentElement!.className).toContain("mt-2");
    expect(picture.style.aspectRatio).toBe("1280 / 800");
    expect(picture.style.maxWidth).toBe(`${Math.round(320 * 1.6)}px`);
    expect(picture.className).toContain("w-full");
    expect(picture.className).toContain("cursor-zoom-in");
    expect(picture.querySelector("[data-region][data-bones] [skullet-loading] [data-bone]")).toBeTruthy();
    expect(picture.querySelector("img")).toBeNull();
  });

  it("loads the picture from the thread's own host, with the image outline, and never lazily (its bytes are in before it is drawn)", async () => {
    fileMedia.mockImplementation(async (_host: string, path: string) => media(path));
    render(<ComputerShotRow block={block([shot(1)])} host="env_box" />);
    await flush();
    expect(fileMedia).toHaveBeenCalledWith("env_box", shot(1).path);
    const img = screen.getByRole("button").querySelector("img")!;
    expect(img.getAttribute("src")).toContain("tempcode-asset://file/");
    expect(img.getAttribute("loading")).toBeNull();
    expect(img.getAttribute("decoding")).toBe("async");
    expect(img.className).toContain("outline-image-outline");
    expect(img.className).toContain("rounded-lg");
  });

  it("sets several pictures in one line 8px apart, each at most 240px tall", async () => {
    fileMedia.mockImplementation(async (_host: string, path: string) => media(path));
    render(<ComputerShotRow block={block([shot(1), shot(2, 800, 1200), shot(3)])} host="local" />);
    await flush();
    const pictures = screen.getAllByRole("button");
    expect(pictures).toHaveLength(3);
    expect(pictures[0].parentElement!.className).toContain("gap-2");
    // each keeps its own shape: the line never stretches a picture to the tallest one
    expect(pictures[0].parentElement!.className).toContain("items-start");
    for (const p of pictures) expect(p.className).toContain("flex-1");
    expect(pictures[1].style.maxWidth).toBe(`${Math.round((240 * 800) / 1200)}px`);
  });

  it("opens the lightbox on the call's pictures, from the one clicked", async () => {
    fileMedia.mockImplementation(async (_host: string, path: string) => media(path));
    render(<ComputerShotRow block={block([shot(1), shot(2)])} host="local" />);
    await flush();
    fireEvent.click(screen.getAllByRole("button")[1]);
    expect(openLightbox).toHaveBeenCalledTimes(1);
    const [items, index, from] = openLightbox.mock.calls[0];
    expect(index).toBe(1);
    expect(from).toBeTruthy();
    expect(items).toHaveLength(2);
    expect(items[1]).toEqual({ environmentId: "local", name: "Screenshot of TextEdit", src: media(shot(2).path).url });
    expect(items[0]).toMatchObject({ environmentId: "local", name: "Screenshot of TextEdit" });
  });

  it("a read that did not answer is not a picture that is gone: one red line with Retry, which asks its host again", async () => {
    vi.spyOn(registry, "environment").mockReturnValue({ name: "The box" } as never);
    fileMedia.mockRejectedValueOnce(new Error("the box is away")).mockImplementation(async (_host: string, path: string) => media(path));
    const { container } = render(<ComputerShotRow block={block([shot(1)])} host="env_box" />);
    await flush();
    // Nothing is known of the picture: it never says the host no longer has it.
    expect(screen.queryByText("The box no longer has this picture")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load this picture");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await flush();
    expect(fileMedia).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.querySelector("img")?.getAttribute("src")).toBe(media(shot(1).path).url);
  });

  // Round 2 (R2-O6): with the host away, each picture of a line drew its own red line and Retry, and Retry dropped to a bone.
  it("says a line of failed pictures once, under the step, and its one Retry asks them all and spins until they answer", async () => {
    vi.spyOn(registry, "environment").mockReturnValue({ name: "The box" } as never);
    fileMedia.mockRejectedValue(new Error("the box is away"));
    const { container } = render(<ComputerShotRow block={block([shot(1), shot(2), shot(3)])} host="env_box" />);
    await flush();
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual(["Couldn't load these pictures"]);
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
    expect(container.querySelectorAll('[data-slot="computer-shot"]')).toHaveLength(0);
    // The press asks every failed picture again; the line stays and Retry spins until they answer.
    let answer!: () => void;
    const answered = new Promise<void>((r) => (answer = r));
    fileMedia.mockReset();
    fileMedia.mockImplementation(async (_host: string, path: string) => {
      await answered;
      return media(path);
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await flush();
    expect(fileMedia).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load these pictures");
    const retry = container.querySelector<HTMLElement>('[data-slot="computer-shot-failed"] button')!;
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(retry.querySelector('[data-slot="busy-label"]')!.hasAttribute("data-busy")).toBe(true);
    // A second press while it spins sends nothing more.
    fireEvent.click(retry);
    expect(fileMedia).toHaveBeenCalledTimes(3);
    await act(async () => answer());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.querySelectorAll("img")).toHaveLength(3);
  });

  // Round 3 (R3-S4): the host answered with the picture's address, then dropped before the image came: a blank frame,
  // no Retry. Round 4 (R4-O2): the wait for the image is the Region's own bone (its hold, its reveal, reduced motion),
  // never a second bone drawn by hand that flashes for a fast picture and leaves a blank frame as it goes.
  it("is ready only once its image has decoded: the one bone covers the wait, and an image that does not come is the failed line with Retry", async () => {
    fileMedia.mockImplementation(async (_host: string, path: string) => media(path));
    const decodes: { src: string; ok: () => void; bad: () => void }[] = [];
    const decode = vi.fn(function (this: HTMLImageElement) {
      return new Promise<void>((ok, bad) => decodes.push({ src: this.src, ok, bad: () => bad(new Error("no image")) }));
    });
    Object.defineProperty(HTMLImageElement.prototype, "decode", { configurable: true, value: decode });
    try {
      const { container } = render(<ComputerShotRow block={block([shot(1), shot(2)])} host="local" />);
      await flush();
      // Answered, not yet decoded: no image, the Region's bone in each picture's place, and no bone of our own.
      expect(decodes).toHaveLength(2);
      expect(container.querySelectorAll("img")).toHaveLength(0);
      expect(container.querySelectorAll('[data-slot="computer-shot"] [data-region][data-bones]')).toHaveLength(2);
      expect(container.querySelector("[data-shot-wait]")).toBeNull();
      await act(async () => decodes[0].ok());
      const first = container.querySelector<HTMLImageElement>("img")!;
      expect(container.querySelectorAll("img")).toHaveLength(1);
      // The image lands whole: no fade of its own from a blank frame.
      expect(first.className).not.toContain("opacity-0");
      expect(first.className).not.toContain("transition");
      // The second image never comes: one red line with Retry; the first stays.
      await act(async () => decodes[1].bad());
      expect(screen.getByRole("alert").textContent).toBe("Couldn't load this picture");
      expect(container.querySelectorAll("img")).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await flush();
      // Retry asks the host again for that picture alone, and waits for its image.
      expect(fileMedia).toHaveBeenCalledTimes(3);
      expect(fileMedia.mock.calls[2][1]).toBe(shot(2).path);
      expect(decodes).toHaveLength(3);
      await act(async () => decodes[2].ok());
      expect(screen.queryByRole("alert")).toBeNull();
      expect(container.querySelectorAll("img")).toHaveLength(2);
      // An address that dies after its image was drawn is the failed read too.
      fireEvent.error(container.querySelectorAll("img")[1]);
      expect(screen.getByRole("alert").textContent).toBe("Couldn't load this picture");
    } finally {
      delete (HTMLImageElement.prototype as { decode?: unknown }).decode;
    }
  });

  // Round 5 (R5-S1): one Retry held both answers until the slower came, so a picture that was ready stayed hidden.
  it("a Retry for several pictures draws each as its own answer lands, and spins until the last", async () => {
    fileMedia.mockRejectedValue(new Error("the host is out of reach"));
    const { container } = render(<ComputerShotRow block={block([shot(1), shot(2)])} host="local" />);
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load these pictures");
    const answers = new Map<string, () => void>();
    fileMedia.mockImplementation((_host: string, path: string) => new Promise((resolve) => answers.set(path, () => resolve(media(path)))));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await flush();
    // The first answers; the second is still out.
    await act(async () => answers.get(shot(1).path)!());
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load this picture");
    const retry = container.querySelector<HTMLElement>('[data-slot="computer-shot-failed"] button')!;
    expect(retry.getAttribute("aria-busy")).toBe("true");
    await act(async () => answers.get(shot(2).path)!());
    expect(container.querySelectorAll("img")).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // Round 7 (R7-S1): the same pictures shown again after another set (a thread that moved hosts and came back)
  // shared the first read's key, so the first read's late answer could overwrite the newer one.
  it("drops a late answer from an earlier read of the same pictures", async () => {
    const answers: ((m: unknown) => void)[] = [];
    fileMedia.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const view = render(<ComputerShotRow block={block([shot(1)])} host="mac" />);
    await flush();
    view.rerender(<ComputerShotRow block={block([shot(1)])} host="box" />);
    await flush();
    view.rerender(<ComputerShotRow block={block([shot(1)])} host="mac" />);
    await flush();
    expect(answers).toHaveLength(3);
    // The newest read answers that the picture is gone; the first read's picture then lands late.
    await act(async () => answers[2](null));
    expect(view.container.querySelector('[data-slot="computer-shot-missing"]')).not.toBeNull();
    await act(async () => answers[0](media(shot(1).path)));
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.querySelector('[data-slot="computer-shot-missing"]')).not.toBeNull();
  });

  it("keeps the pictures that loaded, and says the one that failed in the singular", async () => {
    fileMedia.mockImplementation(async (_host: string, path: string) => {
      if (path === shot(2).path) throw new Error("dropped");
      return media(path);
    });
    const { container } = render(<ComputerShotRow block={block([shot(1), shot(2)])} host="local" />);
    await flush();
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual(["Couldn't load this picture"]);
  });

  it("says a file the host no longer has in the picture's place, naming the host", async () => {
    vi.spyOn(registry, "environment").mockReturnValue({ name: "The box" } as never);
    fileMedia.mockResolvedValue(null);
    render(<ComputerShotRow block={block([shot(1)])} host="env_box" />);
    await flush();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("The box no longer has this picture")).toBeTruthy();
    // No path, no "No such file", no period on a one-line label; this computer's own reads as itself.
    expect(pictureGoneText(null)).toBe("This computer no longer has this picture");
  });

  // The owner's report (2026-12-17): a thread on another computer, read through the box, drew "Couldn't load this
  // picture" for every step, and Retry changed nothing. Such a computer is a relayed lane of this window's: fs.media
  // answers over it, but the asset address is fetched by this window's main process over links of its own, and it
  // has none to that computer. The bytes come over the window's own lane (`media.read`, by fs.media's token).
  describe("a computer this window reaches through the box", () => {
    const TOKEN = "0123456789abcdef0123456789abcdef";
    const far = { kind: "image", mime: "image/jpeg", size: 6, mtimeMs: 1, url: `tempcode-asset://file/${TOKEN}/0001.jpg?v=1&host=env_mini` };
    const slice = (bytes: string, size = 6) => ({ dataBase64: btoa(bytes), mime: "image/jpeg", size, mtimeMs: 1 });
    let urls = 0;
    const blobs = new Map<string, Blob>();

    function stubObjectUrls(): void {
      urls = 0;
      blobs.clear();
      // jsdom has neither.
      Object.assign(URL, {
        createObjectURL: (blob: Blob) => {
          const url = `blob:far/${++urls}`;
          blobs.set(url, blob);
          return url;
        },
        revokeObjectURL: () => undefined,
      });
    }

    function relayed(): void {
      vi.spyOn(registry, "environment").mockImplementation((id: string) => (id === "env_mini" ? ({ id, name: "Mac mini", via: "env_box" } as never) : undefined));
    }

    it("reads the picture's bytes over the window's own lane, never the address its main process cannot fetch", async () => {
      stubObjectUrls();
      relayed();
      fileMedia.mockResolvedValue(far);
      mediaRange.mockImplementation(async (_host: string, _token: string, offset: number) => (offset === 0 ? slice("abc") : slice("def")));
      render(<ComputerShotRow block={block([shot(1)])} host="env_mini" />);
      await flush();
      await flush();
      expect(fileMedia).toHaveBeenCalledWith("env_mini", shot(1).path);
      // Over the far computer's own lane, in parts, by the token fs.media minted: no path crosses.
      expect(mediaRange).toHaveBeenCalledWith("env_mini", TOKEN, 0, expect.any(Number));
      expect(mediaRange).toHaveBeenCalledWith("env_mini", TOKEN, 3, expect.any(Number));
      const img = screen.getByRole("button", { name: "Screenshot of TextEdit" }).querySelector("img")!;
      expect(img.getAttribute("src")).toBe("blob:far/1");
      expect(await blobs.get("blob:far/1")!.text()).toBe("abcdef");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("Retry reads over the lane again and draws the picture that comes", async () => {
      stubObjectUrls();
      relayed();
      fileMedia.mockResolvedValue(far);
      mediaRange.mockRejectedValueOnce(new Error("timeout"));
      render(<ComputerShotRow block={block([shot(1)])} host="env_mini" />);
      await flush();
      await flush();
      expect(screen.getByRole("alert").textContent).toBe("Couldn't load this picture");
      let answer!: (value: unknown) => void;
      mediaRange.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await flush();
      // It spins while it asks, and the line stays.
      expect(screen.getByRole("button", { name: "Retry" }).getAttribute("aria-busy")).toBe("true");
      answer(slice("abcdef"));
      await flush();
      await flush();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("button", { name: "Screenshot of TextEdit" }).querySelector("img")!.getAttribute("src")).toBe("blob:far/1");
    });

    it("a computer that is offline says so in the pictures' place, with no Retry, and they are read again when it is back", async () => {
      stubObjectUrls();
      relayed();
      const offline = { id: "env_mini", name: "Mac mini", own: false, link: { is: "offline", since: null } };
      hostState.mockImplementation(() => offline);
      fileMedia.mockRejectedValue(new Error("unavailable: the Mac is unreachable"));
      const view = render(<ComputerShotRow block={block([shot(1), shot(2)])} host="env_mini" />);
      await flush();
      expect(screen.getByText("Mac mini is offline")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      // It comes back: the pictures are asked for again, unpressed.
      fileMedia.mockResolvedValue(far);
      mediaRange.mockResolvedValue(slice("abcdef"));
      hostState.mockImplementation(() => ({ ...offline, link: { is: "online" } }));
      view.rerender(<ComputerShotRow block={block([shot(1), shot(2)])} host="env_mini" />);
      await flush();
      await flush();
      expect(screen.queryByText("Mac mini is offline")).toBeNull();
      expect(view.container.querySelectorAll("img")).toHaveLength(2);
    });

    it("a far computer with a link of its own keeps its address, and falls back to the lane when that does not load", async () => {
      stubObjectUrls();
      vi.spyOn(registry, "environment").mockReturnValue({ id: "env_box", name: "The box" } as never);
      const decode = vi.fn(function (this: HTMLImageElement) {
        return this.src.startsWith("tempcode-asset:") ? Promise.reject(new Error("503")) : Promise.resolve();
      });
      Object.defineProperty(HTMLImageElement.prototype, "decode", { configurable: true, value: decode });
      try {
        fileMedia.mockResolvedValue({ ...far, url: `tempcode-asset://file/${TOKEN}/0001.jpg?v=1&host=env_box` });
        mediaRange.mockResolvedValue(slice("abcdef"));
        render(<ComputerShotRow block={block([shot(1)])} host="env_box" />);
        await flush();
        await flush();
        expect(mediaRange).toHaveBeenCalledWith("env_box", TOKEN, 0, expect.any(Number));
        expect(screen.getByRole("button", { name: "Screenshot of TextEdit" }).querySelector("img")!.getAttribute("src")).toBe("blob:far/1");
      } finally {
        delete (HTMLImageElement.prototype as { decode?: unknown }).decode;
      }
    });
  });
});
