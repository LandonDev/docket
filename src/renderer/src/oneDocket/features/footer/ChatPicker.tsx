import { memo, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { ChevronDown, X } from "../../../chrome/icons";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { ItemButton } from "../../../components/ui/item";
import { registerToastAnchor, subscribeToastAnchor, toastAnchor } from "../../../lib/toastAnchor";
import { defineChunk } from "../../../lib/lazyChunk";
import { bareKey, keyHint } from "../../../lib/keys";
import { lastWord, TabName } from "../../../work/canvas/TabName";
import { tabEnds } from "../../../work/canvas/tabShrink";
import type { FramePorts } from "../../ports";
import { useFooterPorts, type FooterPorts, fitTabs, readClosed, saveClosed, useChats, type Chat } from "./chats";
import { frameCovered } from "../../../lib/paneCover";
import { ThreadCues } from "../doors/ThreadCues";
import { ThreadActions } from "../doors/ThreadActions";
import { doorKey } from "../doors/shortcut";
import { details, useMastersAtWork } from "./details";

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

const maxTabWidth = 240;

function useFit(names: string[], active: number) {
  const rail = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [first, setFirst] = useState(0);
  const [size, resize] = useState({ space: 0, widths: [] as number[], phone: false });
  const titles = JSON.stringify(names);
  useLayoutEffect(() => {
    const el = rail.current;
    const text = measure.current;
    if (!el || !text) return;
    const layout = () => {
      // clientWidth rounds up. A fraction of a pixel matters at the last close target.
      const space = Math.floor(parseFloat(getComputedStyle(el).width) || el.clientWidth);
      const widths = Array.from(text.children, (span) => Math.ceil(parseFloat(getComputedStyle(span).width) || 0) + 40);
      resize({
        space,
        widths,
        phone: window.innerWidth < 680,
      });
    };
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(el);
    observer.observe(text);
    window.addEventListener("resize", layout);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", layout);
    };
  }, [titles]);
  const natural = size.widths.length === names.length ? size.widths : names.map(() => maxTabWidth);
  const widths = natural.reduce((sum, width) => sum + width, 0) <= size.space
    ? natural
    : natural.map(width => Math.min(width, maxTabWidth));
  const range = size.phone ? { start: active, end: active + 1 } : fitTabs(widths, first, active, size.space);
  useLayoutEffect(() => {
    if (!size.phone) setFirst(range.start);
  }, [range.start, size.phone]);
  return { ...size, ...range, widths, natural, rail, measure };
}

// An empty draft can have no composer anchor. Seat the stack above the
// strip in that case. A mounted pane or approval always takes precedence.
function footerAnchor(el: HTMLElement | null) {
  if (!el) return;
  if (!toastAnchor()) return registerToastAnchor(el);
  let release: (() => void) | undefined;
  const stop = subscribeToastAnchor(() => {
    if (toastAnchor()) return;
    // Registration itself wakes listeners, even while a dialog parks us.
    stop();
    release = registerToastAnchor(el);
  });
  return () => {
    stop();
    release?.();
  };
}

export function ChatPicker({ ports }: { ports: FramePorts }) {
  const footer = useFooterPorts(ports);
  const checkFailure = useRef<() => void>(null);
  // openThread returns void. Check for a failure on frame commits even when
  // the route (and therefore the memoized strip) stays unchanged.
  useLayoutEffect(() => checkFailure.current?.());
  return <Strip ports={footer} ref={checkFailure} />;
}

const Strip = memo(function Strip({ ports, ref }: { ports: FooterPorts; ref: Ref<() => void> }) {
  const pending = useRef<{ from: string; to: string } | null>(null);
  const keyboard = useRef<string | null>(null);
  useImperativeHandle(ref, () => () => {
    if ((pending.current || keyboard.current) && document.querySelector('.one-top ~ [role="alert"]')) {
      pending.current = null;
      keyboard.current = null;
    }
  }, []);
  const [searching, search] = useState(false);
  const [closed, setClosed] = useState(readClosed);
  const { active, open, all } = useChats(ports, searching);
  const tabs = open.filter((chat) => chat.scope.key === active?.scope.key && (chat === active || !closed.has(chat.key)));
  const atWork = useMastersAtWork(tabs);
  const index = Math.max(
    0,
    tabs.findIndex((tab) => tab === active),
  );
  const names = tabs.map((tab) => tab.title);
  const cuts = tabEnds(names);
  const { rail, measure, phone, widths, natural, space, start, end } = useFit(names, index);
  const trigger = useRef<HTMLButtonElement>(null);
  const key = active?.key;

  // Only remove an active tab once the frame actually opened its neighbour.
  // A refused/offline open leaves both the pane and the selection in place.
  useLayoutEffect(() => {
    if (!key) return;
    const previous = pending.current;
    pending.current = null;
    const hide = previous?.to === key ? previous.from : null;
    if (!hide && !closed.has(key)) return;
    setClosed((old) => {
      const next = new Set(old);
      next.delete(key);
      if (hide) next.add(hide);
      return next;
    });
  }, [key, closed]);
  useEffect(() => saveClosed(closed), [closed]);

  function focusCurrent() {
    rail.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (keyboard.current === key) focusCurrent();
    else keyboard.current = null;
  }, [key, start, closed]);

  useEffect(() => {
    function cancel() {
      keyboard.current = null;
      pending.current = null;
    }
    function keep(e: FocusEvent) {
      if (keyboard.current && e.target instanceof Element && e.target.closest("[data-composer-input]")) {
        queueMicrotask(() => {
          if (keyboard.current && document.activeElement === e.target) focusCurrent();
        });
      }
    }
    function shortcut(e: globalThis.KeyboardEvent) {
      // A modifier during an async switch is not a new selection.
      if (["Shift", "Alt", "Control", "Meta"].includes(e.key)) return;
      keyboard.current = null;
      if (e.key === "Escape" || e.key === "Tab") pending.current = null;
      if (!trigger.current || frameCovered() || !doorKey(e, "j")) return;
      e.preventDefault();
      search(true);
    }
    window.addEventListener("keydown", shortcut, true);
    window.addEventListener("blur", cancel);
    window.addEventListener("pointerdown", cancel, true);
    window.addEventListener("focusin", keep, true);
    return () => {
      cancel();
      window.removeEventListener("keydown", shortcut, true);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("focusin", keep, true);
    };
  }, []);

  function close(chat: Chat, byKey: boolean) {
    if (!active || tabs.length < 2 || !tabs.includes(chat)) return;
    if (chat !== active) {
      keyboard.current = byKey && !searching ? active.key : null;
      setClosed((old) => new Set(old).add(chat.key));
      return;
    }
    const next = tabs[index + 1] ?? tabs[index - 1]!;
    keyboard.current = byKey && !searching ? next.key : null;
    pending.current = { from: chat.key, to: next.key };
    ports.openThread(next.ref);
  }

  function move(e: KeyboardEvent, i: number) {
    if (!bareKey(e) || e.nativeEvent.isComposing) return;
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      close(tabs[i]!, true);
    } else if (next !== undefined) {
      e.preventDefault();
      pending.current = null;
      const tab = tabs[(next + tabs.length) % tabs.length]!;
      keyboard.current = tab.key;
      if (tab === active) focusCurrent();
      else ports.openThread(tab.ref);
    }
  }

  if (!active || !tabs.length) return null;
  const hidden = tabs.length - (end - start);
  const label = "Search " + active.scope.place;
  return (
    <nav ref={footerAnchor} className="od-chat-strip" aria-label="Open chats" data-chat-tabs="">
      <ThreadActions rail={ports.rail}>
        <div className="od-chat-rail" ref={rail}>
          <div ref={measure} aria-hidden className="od-chat-measure">
            {names.map((name, i) => (
              <span key={i}>{name}</span>
            ))}
          </div>
          {tabs.slice(start, end).map((chat, offset) => {
            const i = start + offset;
            const description = details(chat, atWork);
            return (
              <div key={chat.key} className="od-chat-slot" style={{ width: phone ? "100%" : Math.min(space, widths[i]!) }}>
                <Tip
                  side="top"
                  label={
                    <span className="grid min-w-0">
                      <span className="truncate">{chat.title}</span>
                      <span className="truncate">{description}</span>
                    </span>
                  }
                >
                  <ItemButton
                    className="od-chat-tab"
                    data-menu-id={chat.id}
                    tabIndex={chat === active ? 0 : -1}
                    aria-label={"Chat " + chat.title}
                    aria-description={description}
                    aria-current={chat === active || undefined}
                    onKeyDown={(e) => move(e, i)}
                    onClick={(e) => {
                      if (phone) search(true);
                      else if (chat !== active) {
                        keyboard.current = e.detail === 0 ? chat.key : null;
                        ports.openThread(chat.ref);
                      }
                    }}
                  >
                    {widths[i]! < natural[i]! ? (
                      <TabName name={chat.title} keep={cuts[i] ?? lastWord(chat.title)} titleRef={() => {}} />
                    ) : (
                      <span className="truncate">{chat.title}</span>
                    )}
                  </ItemButton>
                </Tip>
                {!phone && tabs.length > 1 && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="od-chat-close"
                    tabIndex={-1}
                    aria-label={"Close tab " + chat.title}
                    onClick={(e) => close(chat, e.detail === 0)}
                  >
                    <X aria-hidden />
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </ThreadActions>
      {ports.rail && <ThreadCues id={active.id} />}
      <Tip side="top" label={label} shortcut={keyHint("mod+shift+J")}>
        <Button
          {...picker.intent}
          ref={trigger}
          variant="ghost"
          size="sm"
          className="od-chat-browse"
          aria-label={label}
          aria-description={hidden ? hidden + " other open chats" : undefined}
          aria-haspopup="dialog"
          onClick={() => search(true)}
        >
          All chats
          <ChevronDown aria-hidden />
        </Button>
      </Tip>
      {searching && (
        <Search
          ports={ports}
          active={active}
          all={all}
          tabs={tabs}
          close={(chat) => close(chat, false)}
          dismiss={() => search(false)}
          trigger={trigger}
        />
      )}
    </nav>
  );
});
