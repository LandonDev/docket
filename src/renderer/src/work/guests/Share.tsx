import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { CanvasSource } from "@shared/work";
import { Check, Copy } from "../../chrome/icons";
import { SwapIcon } from "../../motion/IconSwap";
import { Share as ShareGlyph } from "../icons";
import { ModalPanel, useClosingDialog } from "../../chrome/Modal";
import { confirmAction, DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { BusyLabel, Button } from "../../components/ui/button";
import { Tip } from "../../components/tip";
import { Dialog } from "../../components/ui/dialog";
import { loadToast } from "../../components/ui/toaster";
import { copyText } from "../../lib/clipboard";
import { accessWords, gated } from "@shared/work/guestAccess";
import { dayOf, fileShareOf, mayHavePage, ROLE_WORDS, shareHomeOf, shareTargetOf, type GuestLinkRow } from "./api";
import { openUrl } from "../../lib/native";
import { useShareAsked } from "./sharePort";
import type { ShareTarget } from "./ShareSheet";

const ShareSheet = lazy(() => import("./ShareSheet"));

/**
 * Share in a document's or a sheet's header (docs/DESIGN.md "Share"): a ghost extra-small verb that opens the one
 * Share sheet (ShareSheet.tsx, its own chunk, loaded on the press). File → Share… and More reach the same sheet
 * through `openShare(itemId)`. A LifeOS document or sheet and a TempCode one kept as a file make links; any other
 * document or sheet opens the sheet on the one line that says what to do instead; a mail's attachment draws none.
 */
export function ShareButton({ env, source, kind, title, itemId, workspaceId, purdue = false }: { env: string; source: CanvasSource; kind: "document" | "sheet"; title: string; itemId?: string; /** the workspace the item is of: a file a library shows on its own page is shared there */ workspaceId?: string | null; purdue?: boolean }) {
  const key = JSON.stringify(source);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the source by its value: a new object each render is the same source.
  const target = useMemo(() => shareTargetOf(source, kind), [key, kind]);
  // A file whose library shows it on its own web page is shared there: the host is asked once; Share is drawn meanwhile,
  // and reads Share in Teams once a page comes. A library's file whose page the host knows none of greys it, saying where
  // to share it. A press before the answer waits for it, and one after a lost answer asks again: never the sheet that
  // only says no.
  const asks = !!workspaceId && source.at === "file" && mayHavePage(source.path);
  const [page, setPage] = useState<{ key: string; url: string | null | undefined; home?: "Teams" | "OneDrive"; ask: number } | null>(null);
  const [tries, setTries] = useState(0);
  const [held, setHeld] = useState(false);
  const [opens, setOpens] = useState(0);
  useEffect(() => {
    if (!asks) return;
    let live = true;
    void fileShareOf(env, workspaceId!, source).then((got) => live && setPage({ key, url: got?.url, ...(got?.home ? { home: got.home } : {}), ask: tries }));
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the source by its value
  }, [asks, env, workspaceId, key, tries]);
  const known = asks && page?.key === key && page.url !== undefined ? page : null;
  useEffect(() => {
    if (!held || !known) return;
    setHeld(false);
    if (known.url) void openUrl(known.url);
    else if (known.home) sayHome(known.home);
    else setOpens((n) => n + 1);
  }, [held, known]);
  // A press whose own ask was lost too opens the sheet: a press never comes to nothing.
  useEffect(() => {
    if (!held || page?.key !== key || page.url !== undefined || page.ask !== tries) return;
    setHeld(false);
    setOpens((n) => n + 1);
  }, [held, page, key, tries]);
  if (known?.url) return <ShareInHome url={known.url} itemId={itemId} />;
  if (known?.home) return <ShareRefused home={known.home} itemId={itemId} />;
  const hold = asks && !known ? () => {
    // Asked again after a lost answer; either way the press waits for the answer.
    if (page?.key === key && page.url === undefined) setTries((n) => n + 1);
    setHeld(true);
  } : undefined;
  return target ? <ShareOpener env={env} target={target} title={title} itemId={itemId} purdue={purdue} hold={hold} held={held} opens={opens} /> : null;
}

/** Where to share a library's file whose page the host knows none of, said for a press the greyed button cannot take. */
const sayHome = (home: "Teams" | "OneDrive"): void => void loadToast().then((toast) => toast.message(`Share it from ${home}.`));

/**
 * Share in Teams greyed, for a library's file whose page the host knows none of: the row menu's words say where to share
 * it. File → Share… and More still reach it, and are told the same in a toast, never a press that does nothing.
 */
function ShareRefused({ home, itemId }: { home: "Teams" | "OneDrive"; itemId?: string | undefined }) {
  const why = `Share it from ${home}.`;
  const asked = useShareAsked(itemId);
  const seen = useRef(asked);
  useEffect(() => {
    if (asked === seen.current) return;
    seen.current = asked;
    sayHome(home);
  }, [asked, home]);
  return (
    <Tip label={why}>
      <span data-share-refused="" tabIndex={0} aria-description={why} className="focus-ring ms-auto inline-flex rounded-lg">
        <Button data-share-button="" variant="ghost" size="xs" disabled>
          <ShareGlyph />
          Share in {home}
        </Button>
      </span>
    </Tip>
  );
}

/** Share in Teams (or OneDrive): the file's own page in his browser, where Teams shares it; File → Share… opens it too. */
function ShareInHome({ url, itemId }: { url: string; itemId?: string | undefined }) {
  const asked = useShareAsked(itemId);
  const seen = useRef(asked);
  useEffect(() => {
    if (asked === seen.current) return;
    seen.current = asked;
    void openUrl(url);
  }, [asked, url]);
  return (
    <Button data-share-button="" data-share-home="" variant="ghost" size="xs" className="ms-auto" onClick={() => void openUrl(url)}>
      <ShareGlyph />
      Share in {shareHomeOf(url)}
    </Button>
  );
}

/** Share on a project's settings (its Sharing row): the same sheet, for a link that can only view. The row's one press, secondary, as Rules' Edit beside it. */
export function ProjectShare({ env, project, purdue = false }: { env: string; project: { id: string; name: string }; purdue?: boolean }) {
  const target = useMemo<ShareTarget>(() => ({ source: { at: "lifeos", table: "projects", id: project.id } }), [project.id]);
  return <ShareOpener env={env} target={target} title={project.name} purdue={purdue} size="sm" variant="secondary" />;
}

/**
 * `hold`: a press its owner keeps until it knows where Share goes, the button's and File → Share…'s and More's alike;
 * `held`: one is kept, and the button is busy; `opens` going up opens the sheet (a held press's answer).
 */
function ShareOpener({ env, target, title, itemId, purdue = false, size = "xs", variant = "ghost", hold, held = false, opens = 0 }: { env: string; target: ShareTarget; title: string; itemId?: string; purdue?: boolean; size?: "xs" | "sm"; variant?: "ghost" | "secondary"; hold?: (() => void) | undefined; held?: boolean; opens?: number }) {
  const [open, setOpen] = useState(false);
  const asked = useShareAsked(itemId);
  const seen = useRef(asked);
  useEffect(() => {
    if (asked === seen.current) return;
    seen.current = asked;
    if (hold) hold();
    else setOpen(true);
  }, [asked, hold]);
  const opened = useRef(opens);
  useEffect(() => {
    if (opens === opened.current) return;
    opened.current = opens;
    setOpen(true);
  }, [opens]);
  return (
    <>
      <Button data-share-button="" variant={variant} size={size} className={size === "xs" ? "ms-auto" : undefined} aria-busy={held || undefined} onClick={() => (held ? undefined : hold ? hold() : setOpen(true))}>
        {/* A held press: the glyph turns to the spinner in its place (BusyLabel), so the button keeps its width. */}
        {held ? <BusyLabel busy label="" /> : <ShareGlyph />}
        Share
      </Button>
      {open ? (
        <Suspense fallback={null}>
          <ShareSheet env={env} target={target} title={title} purdue={purdue} onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}

/**
 * A link's address, shown once: read only and selectable, with Copy, and what
 * the guest may do until when; a link with a rule says who it opens for, by a
 * mailed code. A copy that fails says so here, and the address
 * stays to select by hand. Used by a new link and by Replace address, in the
 * sheet and in Settings.
 */
export function MadeAddress({ url, link }: { url: string; link: MadeLink }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const copy = async (): Promise<void> => {
    try {
      await copyText(url);
      setCopyError(false);
      setCopied(true);
    } catch {
      setCopyError(true);
    }
  };
  return (
    <div className="flex flex-col gap-2 px-5 py-4">
      <div className="flex h-9 min-w-0 items-center gap-2 rounded-lg border border-input ps-3 pe-1">
        <span className="min-w-0 flex-1 truncate font-mono text-xs select-all">{url}</span>
        <Button variant="ghost" size="xs" onClick={() => void copy()}>
          <SwapIcon swapped={copied} from={<Copy />} to={<Check />} />
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {copyError ? <ErrorLine error="It didn't copy. Select the address to copy it." /> : null}
      <p className="text-xs text-muted-foreground">
        {link.name} can {ROLE_WORDS[link.role].toLowerCase()} until {dayOf(link.expiresAt)}. {gated(link.access) ? `${madeClause(link.access)} ` : ""}This address is shown only now.
      </p>
    </div>
  );
}

/** What a made link's address needs of its row; `access` only where it has a rule. */
type MadeLink = Pick<GuestLinkRow, "name" | "role" | "expiresAt" | "access">;

/**
 * A made link's rule as its own sentence: "Opens for anyone at purdue.edu, once they prove their address." It names
 * no way of proving: the row carries none, and a link whose only way is a sign-in mails no code.
 */
export const madeClause = (access: GuestLinkRow["access"]): string => `Opens for ${accessWords(access)}, once they prove their address.`;

/** The link-made dialog alone: Settings' Replace address opens it on the new address. */
export function MadeLinkDialog({ url, link, title, onClose }: { url: string; link: MadeLink; title: string; onClose(): void }) {
  const { root, closeThen } = useClosingDialog(onClose, false);
  return (
    <Dialog {...root}>
      <ModalPanel onClose={() => closeThen(onClose)} title={`Link for ${link.name}`} description={title} size="sm">
        <MadeAddress url={url} link={link} />
        <DialogFooter confirmLabel="Done" onConfirm={() => closeThen(onClose)} />
      </ModalPanel>
    </Dialog>
  );
}

/**
 * Replace address's question, the sheet's and Settings' alike: the address is kept only as a hash, so a new one is made,
 * shown once to copy (`MadeAddress`), and the one before stops opening.
 */
export function confirmReplace(name: string): Promise<boolean> {
  return confirmAction({ title: "Replace the address?", body: `${name}'s current address stops opening. The new one shows here for you to copy.`, action: "Replace", danger: true });
}

/** Revoke's question, the sheet's and Settings' alike: the address stops opening for good, so it is asked, never undone. */
export function confirmRevoke(name: string): Promise<boolean> {
  return confirmAction({ title: "Revoke the link?", body: `${name}'s address stops opening for good.`, action: "Revoke", danger: true });
}
