import { hostMarkMenuIcon } from "./HostGlyph";
import { useEffect } from "react";
import { sizeWords } from "@shared/copyThere";
import {
  copyFileTo,
  decideHeldCopy,
  dismissCopyNotice,
  openOn,
  thereTargetsNow,
  useCopyNotices,
  useHeldCopies,
  watchHeldCopies,
  type CopyNotice,
  type ThereTarget,
} from "../lib/copyThere";
import { registry } from "../lib/connection";
import { nameInLine } from "../lib/hostWords";
import { AppWindow, Laptop } from "./icons";
import type { MenuRow } from "./menuRows";
import { loadToast, useToastSync } from "./toastSync";

/**
 * Open on… and Copy to… in the menus, and their toasts (lane N6, lib/copyThere.ts). A menu offers a submenu of the
 * computers the verb may reach, each disabled with its state while it cannot take work; none, no row. A copy is one
 * toast that counts what has gone, then says where it went; on the giver each copy waiting for him is one toast with
 * Keep and Discard that stays until pressed, as a held ask does.
 */

const NOTICE_MS = 8_000;

/** "Open on" or "Copy to" as a submenu of computers, its rows' ids `<prefix>:<environment id>`; null with none. */
export function thereSub(id: "open-on" | "copy-to", targets: readonly ThereTarget[]): MenuRow | null {
  if (!targets.length) return null;
  return {
    kind: "sub",
    id,
    label: id === "open-on" ? "Open on" : "Copy to",
    icon: id === "open-on" ? AppWindow : Laptop,
    items: targets.map((t) => ({ kind: "item", id: `${id}:${t.environmentId}`, label: t.name, icon: hostMarkMenuIcon(t.environmentId), ...(t.ok ? {} : { disabled: true, reason: t.reason }) })),
  };
}

/** The computer a `<prefix>:<id>` pick names, or null for another row. */
export function pickedThere(prefix: "open-on" | "copy-to", pick: string): string | null {
  return pick.startsWith(`${prefix}:`) ? pick.slice(prefix.length + 1) : null;
}

const nameOf = (id: string): string => registry.environment(id)?.name ?? id;

/** Open a thread on another computer: that computer's window comes forward with it; a refusal is a toast. */
export function openThreadOn(to: string, thread: { id: string; host: string }): void {
  const where = nameInLine(nameOf(to));
  void openOn(to, { thread }).then(
    () => loadToast().then((toast) => toast(`Opened on ${where}`, { duration: NOTICE_MS })),
    (err: unknown) => loadToast().then((toast) => toast.error(`Couldn't open on ${where}`, { description: firstLine(err) })),
  );
}

/** Copy a file of this window's own computer to `to`; the toasts follow it. */
export function copyTo(to: string, path: string): void {
  void copyFileTo(path, { environmentId: to, name: nameOf(to) }).catch(() => undefined);
}

const firstLine = (err: unknown): string => (err instanceof Error ? err.message : String(err)).split("\n")[0]!;

function noticeTitle(n: CopyNotice): string {
  const where = nameInLine(n.toName);
  if (n.error) return `Couldn't copy ${n.name} to ${where}`;
  if (n.held) return `Sent ${n.name} to ${where}`;
  return n.done ? `Copied ${n.name} to ${where}` : `Copying ${n.name} to ${where}`;
}

/** The toasts: each copy from this window, and on this computer each copy waiting for his press. */
export function CopyToasts(): null {
  useEffect(watchHeldCopies, []);
  useToastSync(
    useCopyNotices(),
    (n) => `copy:${n.key}`,
    (toast, n, id) => {
      const done = () => dismissCopyNotice(n.key);
      const title = noticeTitle(n);
      if (n.error) return void toast.error(title, { id, description: n.error.split("\n")[0], duration: Infinity, closeButton: true, onDismiss: done });
      if (n.held) return void toast(title, { id, description: "It waits there to be kept", duration: NOTICE_MS, onDismiss: done, onAutoClose: done });
      if (!n.done) return void toast.loading(title, { id, description: n.size ? `${sizeWords(n.sent)} of ${sizeWords(n.size)}` : undefined, duration: Infinity });
      const path = n.path;
      toast(title, {
        id,
        duration: NOTICE_MS,
        onDismiss: done,
        onAutoClose: done,
        ...(path ? { action: { label: "Open there", onClick: () => void openOn(n.to, { received: path }).catch((err: unknown) => toast.error(`Couldn't open ${n.name}`, { description: firstLine(err) })) } } : {}),
      });
    },
    (n) => JSON.stringify([n.sent, n.size, !!n.done, !!n.held, n.error ?? null]),
  );
  useToastSync(
    useHeldCopies(),
    (h) => `copy-held:${h.id}`,
    (toast, h, id) => {
      const decide = (keep: boolean) => () =>
        void decideHeldCopy(h.id, keep).catch((err: unknown) => toast.error(`Couldn't ${keep ? "keep" : "discard"} ${h.name}`, { description: firstLine(err) }));
      toast(`${h.from ? nameOf(h.from) : "Another computer"} sent ${h.name}`, {
        id,
        description: sizeWords(h.size),
        duration: Infinity,
        dismissible: false,
        action: { label: "Keep", onClick: decide(true) },
        cancel: { label: "Discard", onClick: decide(false) },
      });
    },
    (h) => h.id,
  );
  return null;
}

/** The Copy to rows for a file of this window's own computer, read when the menu opens. */
export const copyToSub = (): MenuRow | null => thereSub("copy-to", thereTargetsNow("copy.piece"));
