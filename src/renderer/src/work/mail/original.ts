import type { ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { loadBytes } from "work-kit/mail";
import { loadToast } from "../../components/ui/toaster";
import { saveDownload } from "../../lib/native";

/**
 * "Download original" (docs/agents/work-mail.md "The Mail view"): a mail LifeOS received itself, as it arrived. LifeOS
 * fetches the raw message on asking (`mailSafety:exportEml`) and answers with the file's link once it is up
 * (`mailSafety:eml`); the bytes go into Downloads under the mail's subject, as other files from mail do.
 */

type Eml = { messageId: string; status: "pending" | "ready" | "failed"; url?: string; error?: string };
const EXPORT = makeFunctionReference<"mutation", { messageId: string }, string>("mailSafety:exportEml");
const EML = makeFunctionReference<"query", { fetchId: string }, Eml>("mailSafety:eml");

/** Longer than LifeOS's fetch ever takes; past it the wait ends as a refusal, never a spinner left turning. */
export const ORIGINAL_WAIT_MS = 120_000;

/** The file's name: its Subject header when that is plain text, else a fixed one (Downloads numbers repeats). */
export function emlName(bytes: Uint8Array): string {
  const head = new TextDecoder().decode(bytes.subarray(0, 16_384)).split(/\r?\n\r?\n/)[0] ?? "";
  const subject = /^subject:[ \t]*(.*(?:\r?\n[ \t].*)*)/im.exec(head)?.[1]?.replace(/\r?\n[ \t]+/g, " ").trim();
  const plain = subject && !subject.includes("=?") ? subject.replace(/[\\/:*?"<>|\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) : "";
  return `${plain || "Original message"}.eml`;
}

/** The link once LifeOS has the file; its reason when it could not fetch it, or the signal's when the wait ran out. */
export function emlLink(convex: Pick<ConvexReactClient, "watchQuery">, fetchId: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const watch = convex.watchQuery(EML, { fetchId });
    let stop = (): void => {};
    const late = (): void => settle(() => reject(signal.reason));
    signal.addEventListener("abort", late, { once: true });
    const settle = (end: () => void): void => {
      signal.removeEventListener("abort", late);
      stop();
      end();
    };
    const read = (): void => {
      let eml: Eml | undefined;
      try {
        eml = watch.localQueryResult();
      } catch (error) {
        return settle(() => reject(error));
      }
      if (eml?.url) settle(() => resolve(eml.url!));
      else if (eml?.status === "failed") settle(() => reject(new Error(eml.error || "LifeOS could not fetch the original")));
    };
    stop = watch.onUpdate(read);
    read();
  });
}

/** A step that cannot itself be stopped, ended by the signal's reason when it aborts first. */
function until<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return Promise.race([work, new Promise<never>((_, reject) => (signal.aborted ? reject(signal.reason) : signal.addEventListener("abort", () => reject(signal.reason), { once: true })))]);
}

/**
 * Asks LifeOS for the original and saves it, with a loading toast while LifeOS fetches it. One deadline covers the
 * asking, the wait for the link and the transfer, which it aborts.
 */
export async function saveOriginal(convex: Pick<ConvexReactClient, "mutation" | "watchQuery">, messageId: string, waitMs = ORIGINAL_WAIT_MS): Promise<void> {
  const toast = await loadToast();
  const waiting = toast.loading("Getting the original…");
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new Error("LifeOS did not fetch the original in time")), waitMs);
  const { signal } = deadline;
  try {
    const url = await emlLink(convex, await until(signal, convex.mutation(EXPORT, { messageId })), signal);
    const file = await loadBytes(url, async (at) => {
      const res = await fetch(at, { credentials: "omit", referrerPolicy: "no-referrer", signal });
      if (!res.ok) throw new Error(`file ${res.status}`);
      return res.blob();
    });
    const bytes = new Uint8Array(await file.arrayBuffer());
    await saveDownload(emlName(bytes), bytes);
  } finally {
    clearTimeout(timer);
    toast.dismiss(waiting);
  }
}
