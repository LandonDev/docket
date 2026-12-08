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

/** The link once LifeOS has the file; its reason when it could not fetch it, or it took too long. */
export function emlLink(convex: Pick<ConvexReactClient, "watchQuery">, fetchId: string, waitMs = ORIGINAL_WAIT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    const watch = convex.watchQuery(EML, { fetchId });
    let stop = (): void => {};
    const timer = setTimeout(() => settle(() => reject(new Error("LifeOS did not fetch the original in time"))), waitMs);
    const settle = (end: () => void): void => {
      clearTimeout(timer);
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

/** Asks LifeOS for the original and saves it, with a loading toast while LifeOS fetches it. */
export async function saveOriginal(convex: Pick<ConvexReactClient, "mutation" | "watchQuery">, messageId: string): Promise<void> {
  const toast = await loadToast();
  const waiting = toast.loading("Getting the original…");
  try {
    const url = await emlLink(convex, await convex.mutation(EXPORT, { messageId }));
    const bytes = new Uint8Array(await (await loadBytes(url)).arrayBuffer());
    await saveDownload(emlName(bytes), bytes);
  } finally {
    toast.dismiss(waiting);
  }
}
