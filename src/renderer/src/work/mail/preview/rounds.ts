import type { ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import type { MailClient } from "work-kit/mail";
import type { Round } from "../rounds";

/**
 * LifeOS's rounds of the held draft ("c-held", the reminder a thread wrote) for the preview page: three writes by
 * the thread, the last what the draft says now. Only `compose:rounds` and `compose:get` answer; nothing is written.
 */
export function roundsStandIn(client: MailClient): ConvexReactClient {
  const now = Date.now();
  const marisol = { name: "Marisol Rivera", address: "marisol@riveradental.com" };
  const by = "agent:box:thread-overdue";
  const plan = { name: "Invoice-1042.pdf", size: 182_000 };
  const words = (body: string) => `Hi Marisol,\n\n${body}\n\nLandon Hale\nUnify Platforms`;
  const rounds: Round[] = [
    { n: 3, by, at: now - 92 * 60_000, kind: "write", subject: "Invoice 1042 is 14 days past due", to: [marisol], cc: [], bcc: [], files: [plan], text: words("A reminder that invoice 1042 for $1,850.00 was due on November 4. It is attached again with PO 7731 on it. If it has gone out already, thank you, and ignore this.") },
    { n: 2, by, at: now - 140 * 60_000, kind: "write", subject: "Invoice 1042 is past due", to: [marisol], cc: [], bcc: [{ name: "Books", address: "books@unifyplatforms.com" }], files: [plan], text: words("A reminder that invoice 1042 for $1,850.00 was due on November 4. It is attached again. If it has gone out already, ignore this.") },
    { n: 1, by, at: now - 190 * 60_000, kind: "write", subject: "Invoice 1042", to: [marisol], cc: [{ name: "Front desk", address: "frontdesk@riveradental.com" }], bcc: [], files: [], text: words("Invoice 1042 was due on November 4. Could you let me know when it will be paid?") },
  ];
  const answer = (name: string): unknown => {
    if (name === "compose:rounds") return rounds;
    if (name === "compose:get") {
      const row = rounds[0]!;
      return { row: { message: { subject: row.subject, to: row.to, cc: row.cc, bcc: row.bcc, attachments: row.files, text: row.text } } };
    }
    return null;
  };
  void client;
  return {
    watchQuery: (ref: FunctionReference<"query">) => ({ localQueryResult: () => answer(getFunctionName(ref)), onUpdate: () => () => {} }),
    mutation: async () => null,
    query: async (ref: FunctionReference<"query">) => answer(getFunctionName(ref)),
  } as unknown as ConvexReactClient;
}
