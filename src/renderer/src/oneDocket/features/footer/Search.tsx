import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { HostGlyph } from "../../../chrome/HostGlyph";
import { X } from "../../../chrome/icons";
import { Button } from "../../../components/ui/button";
import { ChoiceSelect } from "../../../components/choice-select";
import { ModalBody, ModalPanel } from "../../../chrome/Modal";
import { Dialog } from "../../../components/ui/dialog";
import { Input } from "../../../components/ui/input";
import { ItemButton } from "../../../components/ui/item";
import { spansHosts } from "../../../lib/hostSpan";
import { dayTime } from "../../../lib/duration";
import { marksAtRest } from "../../../lib/threadStripModel";
import { bareKey } from "../../../lib/keys";
import { useLastSeen, useSeenFloor } from "../../../lib/sessionSeen";
import { housedIds, threadRow } from "../../../lib/workspaceSessions";
import { ModelMark } from "../../../surfaces/threads/ModelMark";
import { TypeGlyph } from "../../../surfaces/threads/TypeGlyph";
import type { Chat, FooterPorts } from "./chats";
import { StatusMark } from "../../../components/ui/status";
import { reveal } from "../../../components/ui/reveal";
import { details, chatStatus, shownStatus, useMastersAtWork } from "./details";

function ChatDetails({ chat, place, host }: { chat: Chat; place: boolean; host: boolean }) {
  const mark = chatStatus(chat, useMastersAtWork([chat]));
  const resting = mark && !marksAtRest(mark.state);
  return (
    <>
      {!mark && <span className="text-xs text-muted-foreground">Draft</span>}
      {mark && !resting && <StatusMark state={mark.state} word={mark.word} detail={mark.detail} still />}
      {(place || host || chat.offline || resting) && (
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          {place && <span className="truncate">{chat.scope.place}</span>}
          {host && <HostGlyph environmentId={chat.environmentId} />}
          {chat.offline && <span className="shrink-0">Offline</span>}
          {resting && chat.meta && <span className="ml-auto shrink-0 tabular-nums">{dayTime(chat.meta.updatedAt)}</span>}
        </span>
      )}
    </>
  );
}

const filters = ["All", "Here", "Masters", "Running", "Waiting", "Unread"] as const;
type Filter = (typeof filters)[number];
const batch = 50;

export default function Search({
  active,
  all,
  tabs,
  ports,
  close,
  dismiss,
  trigger,
}: {
  active: Chat;
  all: Map<string, Chat>;
  tabs: Chat[];
  ports: FooterPorts;
  close(chat: Chat): void;
  dismiss(): void;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  const [query, type] = useState("");
  const [filter, select] = useState<Filter>("Here");
  const [pointed, point] = useState<string>();
  const [limit, show] = useState(batch);
  const input = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLButtonElement>(null);
  const seen = useLastSeen();
  const floor = useSeenFloor();
  const atWork = useMastersAtWork([...all.values()]);
  const rows = useMemo(() => {
    const chats = Array.from(all.values());
    const housed = housedIds(chats.flatMap((chat) => (chat.meta ? [chat.meta] : [])));
    const text = query.trim().toLowerCase();
    return chats.filter((chat) => {
      const m = chat.meta;
      if (filter === "Here" && chat.scope.key !== active.scope.key) return false;
      if (filter === "Masters" && !m?.isMaster) return false;
      const status = shownStatus(chat, atWork);
      if (filter === "Running" && status !== "running" && status !== "starting") return false;
      if (filter === "Waiting" && m?.status !== "waiting") return false;
      if (filter === "Unread" && (!m || !threadRow(m, seen, floor, housed.has(chat.id)).unread)) return false;
      return !text || [chat.title, chat.scope.place, m?.threadType, m?.model, details(chat, atWork)].join(" ").toLowerCase().includes(text);
    });
  }, [all, active.scope.key, query, filter, seen, floor, atWork]);
  const mixed = useMemo(() => {
    const hosts = new Map<string, Set<string>>();
    for (const { scope, ref, meta } of all.values()) {
      if (!meta) continue;
      const set = hosts.get(scope.key) ?? new Set<string>();
      set.add(ref.host);
      hosts.set(scope.key, set);
    }
    return new Set([...hosts].filter(([, ids]) => spansHosts(ids)).map(([key]) => key));
  }, [all]);
  const cursor = Math.max(
    0,
    rows.findIndex((chat) => chat.key === pointed),
  );
  const current = rows[cursor];
  useLayoutEffect(() => {
    result.current?.scrollIntoView?.({ block: "nearest" });
  }, [current?.key, filter, query]);

  function open(chat: Chat) {
    dismiss();
    if (chat !== active) ports.openThread(chat.ref);
  }
  function reset() {
    point(undefined);
    show(batch);
  }
  function changeFilter(next: Filter) {
    select(next);
    reset();
    input.current?.focus();
  }
  const options = filters.map(value => ({ value, label: value === "Here" ? active.scope.label : value }));
  return (
    <Dialog
      open
      onOpenChange={(on) => {
        if (!on) dismiss();
      }}
    >
      <ModalPanel
        title="All chats"
        size="sm"
        instant
        closeLabel="Close search"
        initialFocus={input}
        finalFocus={trigger}
        className="od-chat-picker @container top-[max(0.5rem,10dvh)] max-h-[calc(100dvh-max(0.5rem,10dvh)-0.5rem)] translate-y-0 starting:translate-y-0"
      >
        <ModalBody className="shrink-0 gap-2 pb-2">
          <Input
            ref={input}
            aria-label="Find a chat"
            placeholder="Find a chat or child thread"
            value={query}
            onChange={(e) => {
              type(e.target.value);
              reset();
            }}
            onKeyDown={(e) => {
              if (!bareKey(e) || e.nativeEvent.isComposing || !current) return;
              if (e.key === "Enter") {
                e.preventDefault();
                open(current);
              } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const i = (cursor + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
                point(rows[i]!.key);
                show((old) => Math.max(old, i + 1));
              }
            }}
          />
          <ChoiceSelect label="Filter" size="sm" className="max-w-full @min-[420px]:hidden"
            value={filter} options={options} onChange={changeFilter} />
          <div className="hidden gap-1 @min-[420px]:flex">
            {options.map(({ value: f, label }) => (
              <Button
                key={f}
                variant="ghost"
                size="sm"
                className="min-w-0 shrink-0 px-2 aria-pressed:bg-muted data-[here]:shrink"
                data-here={f === "Here" || undefined}
                aria-pressed={f === filter}
                onClick={() => changeFilter(f)}
              >
                <span className="truncate">{label}</span>
              </Button>
            ))}
          </div>
        </ModalBody>
        <div className="sr-only" role="status">
          {current ? current.title + ", " + (cursor + 1) + " of " + rows.length : "No matching threads"}
        </div>
        <div className="min-h-0 overflow-x-hidden overflow-y-auto px-3 pb-2">
          {rows.slice(0, limit).map((chat) => (
            <div key={chat.key} className="group/row flex items-center">
              <ItemButton
                size="xs"
                ref={chat === current ? result : null}
                className="min-w-0 flex-1 flex-nowrap items-start rounded-md hover:bg-hover-fill aria-[current=true]:bg-muted"
                aria-label={chat.title}
                aria-description={details(chat, atWork)}
                aria-current={chat === current || undefined}
                onClick={() => open(chat)}
              >
                <TypeGlyph type={chat.meta?.threadType} className="mt-0.5 size-4 shrink-0" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-[13px] leading-5">
                  <span className="flex items-start gap-2">
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{chat.title}</span>
                    {chat.meta && <ModelMark meta={chat.meta} className="max-w-[40%]" />}
                  </span>
                  <ChatDetails chat={chat} place={filter !== "Here"} host={mixed.has(chat.scope.key)} />
                </span>
              </ItemButton>
              {tabs.length > 1 && tabs.includes(chat) && (
                <span className={reveal("row", { row: true })}>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="size-8 shrink-0"
                    aria-label={"Close tab " + chat.title}
                    onClick={() => {
                      input.current?.focus();
                      close(chat);
                    }}
                  >
                    <X />
                  </Button>
                </span>
              )}
            </div>
          ))}
          {!rows.length && <p className="px-2 py-4 text-[13px] text-muted-foreground">No matching threads.</p>}
          {rows.length > limit && (
            <Button size="sm" variant="ghost" onClick={() => show(limit + batch)}>
              Show more chats
            </Button>
          )}
        </div>
      </ModalPanel>
    </Dialog>
  );
}
