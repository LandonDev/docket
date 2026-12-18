import type { GuestGateFacts } from "@shared/work/guestAccess";
import type { CodeRefusal } from "../../shared/code/words";

/** Every line the gate says (docs/agents/work-guests.md "The code"). `owner`: his name, as the link's answer gave it. */

const or = (items: string[]): string => new Intl.ListFormat("en", { type: "disjunction" }).format(items);
const him = (owner: string): string => owner || "the person who sent it";

export const lead = (owner: string): string => (owner ? `${owner} shared this with certain people.` : "This was shared with certain people.");
export const cantSend = (owner: string): string => `We can’t send a code right now. Try again later, or ask ${him(owner)}.`;
export const CAPPED = "Too many codes were asked for. Try again later.";
export const atDomain = (domains: string[]): string => `Use an address at ${or(domains)}.`;
export const domainHint = (domains: string[]): string => `An address at ${or(domains)}.`;
export const NO_NAME = "Enter your name.";
export const NAME_TAKEN = "That name is in use here.";
export const NO_EMAIL = "Enter your email.";
export const NOT_EMAIL = "Enter a whole address, like name@example.com.";

/**
 * The line under the code's label. Under a named rule every address gets these words, on the list or not, so the
 * page cannot be used to read the list; under a domain rule the address is known to fit, and the code is on its way.
 */
export const sentLine = (gate: GuestGateFacts): string => (gate.kind === "emails" ? "If this address can open the link, a code is on its way." : "A code is on its way to this address.");

/** A code a newer ask took the place of: only the window that asked last may use its code. */
export const REPLACED: CodeRefusal = { words: "A newer code was asked for in another window.", stuck: true };
export const MAIL_FAILED = "The mail with your code could not be sent.";
export const full = (owner: string): { title: string; detail: string } => ({ title: "This link is full", detail: `Ask ${him(owner)}.` });

/** A sign-in somewhere else, as its press reads. */
export const SIGNIN_LABEL = { google: "Continue with Google", microsoft: "Continue with Microsoft" } as const;
/**
 * The browser keeps nothing for this tab, so a guest sent to a provider could not come back. `code`: a code can be
 * mailed on this link, and is the way that is left; where sign-in is the only way, another browser is.
 */
export const noStash = (code: boolean): string => `This browser can’t keep your place while you sign in. ${code ? "Use a code instead." : "Open the link in another browser."}`;

/**
 * Why a sign-in let nobody in, in one line. `code`: a code can be mailed on this link, so the line says the way that
 * is left. A proven address the link does not take is told so: only its owner signed in with it.
 */
export function signinProblem(why: "unverified" | "rule" | "expired" | "failed", gate: GuestGateFacts, code: boolean): string {
  if (why === "rule") return gate.kind === "domain" && gate.domains?.length ? atDomain(gate.domains) : "That account’s address can’t open this link.";
  if (why === "unverified") return code ? "That account doesn’t prove its address. Use a code instead." : "That account doesn’t prove its address.";
  return code ? "That sign-in didn’t go through. Try again, or use a code instead." : "That sign-in didn’t go through. Try again.";
}

/** A callback with nothing kept for it in this tab: the sign-in was started somewhere else. */
export const LOST = { title: "Open the link again", detail: "This sign-in was started in another browser or tab. Open the link you were sent and sign in from there." } as const;

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What the page can say of the two fields before it asks: one left empty, an address that is not one, or one outside a domain rule's domains. */
export function checkFields(gate: GuestGateFacts, name: string, email: string): { name?: string; email?: string } {
  const out: { name?: string; email?: string } = {};
  if (!name.trim()) out.name = NO_NAME;
  const e = email.trim().toLowerCase();
  if (!e) out.email = NO_EMAIL;
  else if (!ADDRESS.test(e)) out.email = NOT_EMAIL;
  else if (gate.kind === "domain" && gate.domains?.length && !gate.domains.some((d) => e.endsWith(`@${d.toLowerCase()}`))) out.email = atDomain(gate.domains);
  return out;
}
