import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mediaRange } = vi.hoisted(() => ({ mediaRange: vi.fn() }));
vi.mock("./fs", () => ({ mediaRange }));

import { registry } from "./connection";
import { dropFarMedia, farMediaUrl, farUrlHeld, forgetFarMedia, reachedThroughBox } from "./farMedia";

const TOKEN = "0123456789abcdef0123456789abcdef";
const media = (n = 1) => ({ mime: "image/jpeg", url: `tempcode-asset://file/${TOKEN}/000${n}.jpg?v=${n}&host=env_mini` });
const slice = (bytes: string, size: number) => ({ dataBase64: btoa(bytes), mime: "image/jpeg", size, mtimeMs: 1 });

let made: Blob[] = [];
const revoked: string[] = [];

beforeEach(() => {
  made = [];
  revoked.length = 0;
  Object.assign(URL, {
    createObjectURL: (blob: Blob) => `blob:${made.push(blob)}`,
    revokeObjectURL: (url: string) => void revoked.push(url),
  });
});

afterEach(() => {
  forgetFarMedia();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("farMediaUrl", () => {
  it("reads the whole file in parts by its token and holds it as one object URL of its type", async () => {
    mediaRange.mockImplementation(async (_env: string, _token: string, offset: number) => (offset === 0 ? slice("abc", 5) : slice("de", 5)));
    const url = await farMediaUrl("env_mini", media());
    expect(url).toBe("blob:1");
    expect(mediaRange.mock.calls.map((c) => c.slice(0, 3))).toEqual([
      ["env_mini", TOKEN, 0],
      ["env_mini", TOKEN, 3],
    ]);
    expect(made[0].type).toBe("image/jpeg");
    expect(await made[0].text()).toBe("abcde");
    // Read once per address.
    expect(await farMediaUrl("env_mini", media())).toBe("blob:1");
    expect(mediaRange).toHaveBeenCalledTimes(2);
  });

  it("keeps no failed read, so the next ask reads again", async () => {
    mediaRange.mockRejectedValueOnce(new Error("timeout")).mockResolvedValue(slice("abc", 3));
    await expect(farMediaUrl("env_mini", media())).rejects.toThrow("timeout");
    expect(await farMediaUrl("env_mini", media())).toBe("blob:1");
  });

  it("refuses a file the host no longer serves, one that answers no bytes, one past 32 MB, and an address with no token", async () => {
    mediaRange.mockResolvedValueOnce(null);
    await expect(farMediaUrl("env_mini", media(1))).rejects.toThrow();
    mediaRange.mockResolvedValueOnce(slice("", 3));
    await expect(farMediaUrl("env_mini", media(2))).rejects.toThrow("no bytes");
    mediaRange.mockResolvedValueOnce(slice("abc", 33 * 1024 * 1024));
    await expect(farMediaUrl("env_mini", media(3))).rejects.toThrow("too large");
    await expect(farMediaUrl("env_mini", { mime: "image/jpeg", url: "/w/a.jpg" })).rejects.toThrow();
  });

  it("a dropped address is revoked and read again", async () => {
    mediaRange.mockResolvedValue(slice("abc", 3));
    await farMediaUrl("env_mini", media());
    dropFarMedia("env_mini", media());
    await Promise.resolve();
    expect(revoked).toEqual(["blob:1"]);
    // The lightbox never gets a URL it let go of; any other address is drawn as it is.
    expect(farUrlHeld("blob:1")).toBe(false);
    expect(await farMediaUrl("env_mini", media())).toBe("blob:2");
    expect(farUrlHeld("blob:2")).toBe(true);
    expect(farUrlHeld("tempcode-asset://file/x/a.jpg")).toBe(true);
  });

  it("holds the newest 64, revoking the one it lets go", async () => {
    mediaRange.mockResolvedValue(slice("abc", 3));
    for (let n = 1; n <= 65; n++) await farMediaUrl("env_mini", media(n));
    await Promise.resolve();
    expect(revoked).toEqual(["blob:1"]);
  });
});

describe("reachedThroughBox", () => {
  it("is a computer this window reaches by a relayed lane (`via`), never one of its own links", () => {
    vi.spyOn(registry, "environment").mockImplementation((id: string) => (id === "env_mini" ? ({ id, via: "env_box" } as never) : ({ id } as never)));
    expect(reachedThroughBox("env_mini")).toBe(true);
    expect(reachedThroughBox("env_box")).toBe(false);
  });
});
