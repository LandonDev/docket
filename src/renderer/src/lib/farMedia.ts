import { mediaRange, type FileMedia } from "./fs";
import { registry } from "./connection";

/**
 * A media file of another computer, read over this window's own lane to it. An `fs.media` address is fetched by the
 * window's main process over links of its own (main/assets.ts `serveRemoteMedia`), and those are only the hosts it
 * saved, the box: a computer the window reaches through the box (a relayed lane, lib/farHosts.ts `via`) has none,
 * so its address never loads. Its bytes come over the lane that answered `fs.media`, by the token that read minted
 * (`media.read`, the phone's path): no path crosses, and the host serves only what its fence admitted. Held as an
 * object URL, the newest `HELD` of them; one that is dropped is revoked.
 */

/** The most bytes one read asks for (server/media.ts MEDIA_READ_CHUNK_BYTES). */
const PART = 2 * 1024 * 1024;
/** A picture, not a film: past this the read is refused. */
const MOST = 32 * 1024 * 1024;
const HELD = 64;

const TOKEN = /^tempcode-asset:\/\/file\/([a-f0-9]{32})\//;

/** Whether this window reaches the computer through the box, so its main process cannot fetch its files. */
export const reachedThroughBox = (environmentId: string): boolean => !!registry.environment(environmentId)?.via;

/** By host and address (its token and mtime), least recently used first. */
const held = new Map<string, Promise<string>>();

function decodeBase64(data: string): Uint8Array<ArrayBuffer> {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function readWhole(environmentId: string, token: string, mime: string): Promise<string> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = Infinity;
  let offset = 0;
  while (offset < size) {
    const part = await mediaRange(environmentId, token, offset, PART);
    if (!part) throw new Error("the host no longer serves this file");
    size = part.size;
    if (size > MOST) throw new Error("too large to read here");
    const bytes = decodeBase64(part.dataBase64);
    if (bytes.length === 0 && offset < size) throw new Error("the host answered no bytes");
    parts.push(bytes);
    offset += bytes.length;
  }
  return URL.createObjectURL(new Blob(parts, { type: mime }));
}

/** The file as an object URL of this window, read over its lane once per address; a read that fails is not kept. */
export function farMediaUrl(environmentId: string, media: Pick<FileMedia, "url" | "mime">): Promise<string> {
  const token = TOKEN.exec(media.url)?.[1];
  if (!token) return Promise.reject(new Error("not a media address"));
  const key = `${environmentId}\n${media.url}`;
  const hit = held.get(key);
  if (hit) {
    held.delete(key);
    held.set(key, hit);
    return hit;
  }
  const read = readWhole(environmentId, token, media.mime);
  held.set(key, read);
  read.catch(() => {
    if (held.get(key) === read) held.delete(key);
  });
  while (held.size > HELD) {
    const [oldest, url] = held.entries().next().value as [string, Promise<string>];
    held.delete(oldest);
    void url.then((u) => URL.revokeObjectURL(u), () => undefined);
  }
  return read;
}

/** A held URL that no longer loads (revoked, or the image died): the next ask reads it again. */
export function dropFarMedia(environmentId: string, media: Pick<FileMedia, "url">): void {
  const key = `${environmentId}\n${media.url}`;
  const hit = held.get(key);
  if (!hit) return;
  held.delete(key);
  void hit.then((u) => URL.revokeObjectURL(u), () => undefined);
}

/** Drop everything held (tests). */
export function forgetFarMedia(): void {
  for (const read of held.values()) void read.then((u) => URL.revokeObjectURL(u), () => undefined);
  held.clear();
}
