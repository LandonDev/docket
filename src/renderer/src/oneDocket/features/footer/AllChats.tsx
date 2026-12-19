import { useEffect, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import { defineChunk } from "../../../lib/lazyChunk";
import { frameCovered } from "../../../lib/paneCover";
import type { FramePorts } from "../../ports";
import { doorKey } from "../doors/shortcut";
import { useChats, useFooterPorts } from "./chats";
import { onAllChatsDoor } from "./door";

const picker = defineChunk("chatSearch", () => import("./Search"));
const Search = picker.surface(
  "default",
  <span role="status" className="sr-only">
    Opening search
  </span>,
  (retry) => (
    <Button size="sm" variant="ghost" onClick={retry}>
      Retry search
    </Button>
  ),
);

const NONE: never[] = [];
const keep = () => {};

/**
 * All chats: every chat by title, from the one in front, on ⌘⇧J or Pages → All chats. It draws nothing until
 * asked; focus goes back where it was when it closes. Mounted on a thread's route alone, where there is a chat to
 * start from.
 */
export function AllChats({ ports }: { ports: FramePorts }) {
  const footer = useFooterPorts(ports);
  const [searching, search] = useState(false);
  const { active, all } = useChats(footer, searching);
  const origin = useRef<HTMLElement | null>(null);
  const ready = !!active;
  useEffect(() => {
    if (!ready) return;
    const open = () => {
      origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      search(true);
    };
    function shortcut(e: KeyboardEvent) {
      if (frameCovered() || !doorKey(e, "j")) return;
      e.preventDefault();
      open();
    }
    window.addEventListener("keydown", shortcut, true);
    const stop = onAllChatsDoor(open);
    return () => {
      window.removeEventListener("keydown", shortcut, true);
      stop();
    };
  }, [ready]);
  if (!searching || !active) return null;
  return <Search ports={footer} active={active} all={all} tabs={NONE} close={keep} dismiss={() => search(false)} trigger={origin} />;
}

