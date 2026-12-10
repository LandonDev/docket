import type { ClientRequest } from "@shared/contract";
import type { HostKind } from "@shared/computerKind";
import { RELAY_METHODS } from "@shared/contract-relay";
import { isManageMethod, manageMay } from "@shared/manage";
import type { Hello } from "../../../lib/connection/types";
import { LOCAL_ENVIRONMENT_ID, registry, useEnvironmentStatus, useEnvironmentStatuses, type Link } from "../../../lib/connection";
import { capsMay } from "../../../lib/linkMay";
import { kindOf } from "../../../lib/settings/computerKind";
import { useComputerName, type ComputerName } from "../../../lib/settings/computerName";

/**
 * A page's line to one computer (docs/agents/settings.md "Another computer's settings"): this window's own server, or
 * another computer over that computer's own link, or through the box (a relayed lane, lib/farHosts.ts). Its listener,
 * sign-ins, limits and attachment size need `admin` there, not a local window, so a Mac holding an admin key sets the
 * box's from the box's page; a key without it reads what it may and sees the rest as words (`may`). Through the box a
 * setter of plan one's manage table is offered by that table (shared/manage.ts): the giver's window sets his own
 * computers' and a managed computer's name, one of his own sets the others'.
 */

/** The link a computer's page asks: this window's own for its own computer, else that computer's. */
export function hostLink(environmentId: string): Link | undefined {
  return environmentId === LOCAL_ENVIRONMENT_ID || environmentId === registry.primaryEnvironmentId ? registry.primary() : registry.link(environmentId);
}

/** What a request to a computer this window has no link to says. */
export const NOT_LINKED = "This window is not linked to that computer.";

/** One request to one computer; nothing else is written. */
export function hostRequest<T>(environmentId: string, method: string, params: unknown = {}): Promise<T> {
  const link = hostLink(environmentId);
  return link ? link.request<T>(method, params) : Promise.reject(new Error(NOT_LINKED));
}

export type Host = {
  environmentId: string;
  link: Link | undefined;
  /** Its link is open: a page reads and writes only then. */
  connected: boolean;
  name: ComputerName;
  /** Whether this window's key there may make a request: a control it may not use is shown as words. */
  may: (method: ClientRequest["method"], params?: unknown) => boolean;
  request: <T>(method: string, params?: unknown) => Promise<T>;
};

/**
 * Whether a page offers a request: on a computer reached through the box, only what the relay carries, and a setter of
 * the manage table by its row for this window's key and that computer's kind; elsewhere the key's own rule.
 */
export function farMay(via: boolean, hello: Hello | null | undefined, target: HostKind | undefined, method: ClientRequest["method"], params?: unknown): boolean {
  if (!via) return capsMay(hello, method, params);
  if (!Object.hasOwn(RELAY_METHODS, method)) return false;
  if (!isManageMethod(method)) return capsMay(hello, method, params);
  return !hello?.key || manageMay(hello.caps, target, method);
}

/** One computer as a page sees it, following its link's state and the key's rights as they change. */
export function useHost(environmentId: string): Host {
  const status = useEnvironmentStatus(environmentId === LOCAL_ENVIRONMENT_ID ? registry.primaryEnvironmentId : environmentId);
  const name = useComputerName(environmentId);
  const via = !!registry.environment(environmentId)?.via;
  const target = kindOf(useEnvironmentStatuses(), environmentId);
  return {
    environmentId,
    link: hostLink(environmentId),
    connected: status.transport === "open",
    name,
    may: (method, params) => farMay(via, status.lastHello, target, method, params),
    request: (method, params) => hostRequest(environmentId, method, params),
  };
}
