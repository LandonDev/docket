import type { GuestAddress } from "@shared/contract-work-guests";
import { Loaded } from "../../components/bones";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { loadToast } from "../../components/ui/toaster";
import { copyText } from "../../lib/clipboard";
import { registry } from "../../lib/connection";
import { openUrl } from "../../lib/native";
import { useTranscriptHost } from "../../surfaces/transcriptSession";
import { Link } from "../icons";
import type { GuestLinkRow } from "./api";
import { chipWords, useChipLinks } from "./chipLinks";

/**
 * A guest link a thread named by its chip (`[[guest:<id>]]`, docs/agents/work-guests.md "A thread's link"), inline in
 * an answer: a 20px chip on `muted` with the link glyph, as a mail or a person named in an answer is, saying what it is
 * to and for whom, then what they can do and until when. A press opens Copy address and Open: the address is asked of
 * the host with his own key each time and goes no further than his clipboard or his browser.
 */

const SAMPLE = { link: { id: "s", name: "Ken Ito", title: "Q3 budget", role: "edit", source: { at: "lifeos", table: "sheets", id: "s" }, createdAt: 0, expiresAt: Date.now() + 86_400_000, revokedAt: null, by: "agent", lastOpenedAt: null, open: 0 } as GuestLinkRow, home: "" };

const CHIP = "mx-px inline-flex h-5 max-w-full min-w-0 items-center gap-1 rounded-md bg-muted px-1.5 align-[-3px] text-xs leading-5 text-foreground";

export function GuestChip({ id }: { id: string }) {
  const links = useChipLinks(useTranscriptHost(), [id]);
  const got = links === undefined ? undefined : (links?.get(id) ?? { link: null, home: "" });
  return (
    <Loaded data={got} sample={SAMPLE} inline label="Loading guest link">
      {(o) => <ChipBody id={id} link={o.link} home={o.home} />}
    </Loaded>
  );
}

function ChipBody({ id, link, home }: { id: string; link: GuestLinkRow | null; home: string }) {
  if (!link)
    return (
      <span data-guest-chip={id} className={`${CHIP} text-muted-foreground`}>
        <Link className="size-3 shrink-0" />
        <span className="min-w-0 truncate">Guest link not found</span>
      </span>
    );
  const words = chipWords(link);
  const body = (
    <>
      <Link className="size-3 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate">{words.what}</span>
      <span className={words.live ? "shrink-0 text-muted-foreground" : "shrink-0 text-warning"}>{words.facts}</span>
    </>
  );
  if (!words.live || !home) return <span data-guest-chip={id} className={CHIP}>{body}</span>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            data-guest-chip={id}
            className={`${CHIP} cursor-default transition-[background-color,scale] duration-(--dur-fast) ease-(--ease-out) hover:bg-accent active:scale-[0.96] motion-reduce:transition-none`}
          />
        }
      >
        {body}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onClick={() => void withAddress(home, id, copyText, "Address copied")}>Copy address</DropdownMenuItem>
        <DropdownMenuItem onClick={() => void withAddress(home, id, openUrl)}>Open</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The address, asked of the host that holds the link each time, handed to one use and kept nowhere. */
async function withAddress(home: string, id: string, use: (url: string) => unknown, done?: string): Promise<void> {
  const toast = await loadToast();
  try {
    const { url } = await registry.linkOf(home).request<GuestAddress>("work.guests.address", { linkId: id });
    if (!url) return void toast.error("This link's address was not kept. Replace its address in Settings, Files, Guests.");
    await use(url);
    if (done) toast.message(done);
  } catch {
    toast.error("Couldn't reach the computer that holds this link");
  }
}
