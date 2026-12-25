import { useEffect, useMemo, useState } from "react";
import type { ServersState } from "@shared/contract-servers";
import { ChevronDown, ChevronUp, Pause, Play, X } from "../../../chrome/icons";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { Progress } from "../../../components/ui/progress";
import { reveal, yields } from "../../../components/ui/reveal";
import { STATUS_COLUMN, StatusMark } from "../../../components/ui/status";
import { loadToast } from "../../../components/ui/toaster";
import { cn } from "../../../lib/cn";
import { ClashDialog } from "./ClashDialog";
import { copiesInOrder, copiesSum, copyMark, copyName, copyOver, copyRoute, goesRound, leftWords, percentOf, speedWords, type Copy, type Names } from "./copyWords";
import type { Computer } from "./desk";
import { faultOf, type Call } from "./ends";
import { listShown, seeCopies, watchCopy } from "./watch";

type Act = "pause" | "resume" | "stop" | "clear";
type Press = Act | "again";

/** What is being copied and what was, under the panes: it goes on in the service whatever is on screen. */
export function CopiesList({ state, computers, call }: { state: ServersState; computers: readonly Computer[]; call: Call }) {
  const { transfers, servers } = state;
  const [shut, setShut] = useState(false);
  // the clashes he closed without an answer: they stay in the list, and ask again on his press
  const [later, setLater] = useState<ReadonlySet<string>>(new Set());
  // the one asked about stands until its dialog has gone, whatever becomes of the copy
  const [asked, setAsked] = useState<Copy | null>(null);
  const names: Names = useMemo(() => ({ servers, computers }), [servers, computers]);
  useEffect(() => listShown(), []);
  useEffect(() => seeCopies({ transfers, servers }), [transfers, servers]);

  const clashes = transfers.filter((t) => t.state === "clash");
  const next = clashes.find((t) => t.by.who === "owner" && !later.has(t.id));
  if (!asked && next) setAsked(next);
  // one he answered asks anew if it meets another name
  if ([...later].some((id) => !clashes.some((t) => t.id === id))) setLater(new Set([...later].filter((id) => clashes.some((t) => t.id === id))));
  const said = (err: unknown): void => void loadToast().then((toast) => toast.error(faultOf(err).words));
  const act = (t: Copy, what: Act): void => void Promise.resolve(call("servers.transfers.act", { id: t.id, act: what })).catch(said);
  /** One that failed goes on from what it has. One he stopped has nothing left to go on from: it is made anew, and takes the old one's place. */
  const again = async (t: Copy): Promise<void> => {
    const made = t.state === "stopped" ? await call("servers.transfers.start", { from: t.from, to: t.to, clash: t.clash }) : await call("servers.transfers.act", { id: t.id, act: "resume" });
    if (made) watchCopy(call, made);
    if (t.state === "stopped") act(t, "clear");
  };
  const press = (t: Copy, what: Press): void => (what === "again" ? void again(t).catch(said) : act(t, what));
  const over = transfers.filter(copyOver);
  if (!transfers.length && !asked) return null;
  return (
    <section aria-label="Copies" className="@container/copies flex shrink-0 flex-col border-t border-border">
      <div className="flex h-9 items-center pe-1.5">
        <Button variant="ghost" size="sm" aria-expanded={!shut} onClick={() => setShut(!shut)} className="h-9 min-w-0 flex-1 justify-start gap-2 rounded-none px-3 aria-expanded:bg-transparent">
          Copies
          <span className="min-w-0 truncate font-normal text-muted-foreground tabular-nums">{copiesSum(transfers)}</span>
          {shut ? <ChevronUp aria-hidden className="text-muted-foreground" /> : <ChevronDown aria-hidden className="text-muted-foreground" />}
        </Button>
        {over.length && !shut ? (
          <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => over.forEach((t) => act(t, "clear"))}>
            Clear ended
          </Button>
        ) : null}
      </div>
      {shut ? null : (
        <div role="list" className="max-h-[225px] overflow-x-hidden overflow-y-auto pb-1">
          {copiesInOrder(transfers).map((t) => (
            <CopyLine key={t.id} copy={t} names={names} onAct={(what) => press(t, what)} onAnswer={() => setAsked(t)} />
          ))}
        </div>
      )}
      {asked ? (
        <ClashDialog
          key={asked.id}
          copy={asked}
          others={clashes.filter((t) => t.id !== asked.id && t.by.who === "owner")}
          names={names}
          call={call}
          over={!clashes.some((t) => t.id === asked.id)}
          onClose={() => {
            if (clashes.some((t) => t.id === asked.id)) setLater(new Set([...later, asked.id]));
            setAsked(null);
          }}
        />
      ) : null}
    </section>
  );
}

/** One copy: what, from where to where, how far, how fast, how long still. The last gives way to its verbs. */
function CopyLine({ copy, names, onAct, onAnswer }: { copy: Copy; names: Names; onAct(what: Press): void; onAnswer(): void }) {
  const name = copyName(copy);
  const percent = percentOf(copy);
  const moving = copy.state === "running" && !copy.error && percent !== null;
  const mark = copyMark(copy);
  const round = goesRound(copy);
  return (
    <div role="listitem" data-copy={copy.state} className="group/row grid h-9 grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_72px] items-center gap-4 px-3 text-[13px] leading-5 hover:bg-foreground/5 @2xl/copies:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.7fr)_72px_80px]">
      <span className="min-w-0 truncate text-foreground">{name}</span>
      <Tip label={round} disabled={!round}>
        <span className="hidden min-w-0 truncate text-muted-foreground @2xl/copies:block">{copyRoute(copy, names)}</span>
      </Tip>
      {moving ? (
        <Tip label={copy.now ? `${percent}%, ${copy.now}` : `${percent}%`}>
          <Progress value={percent} aria-label={`${name}, ${percent}%`} />
        </Tip>
      ) : (
        <Tip label={mark.detail} disabled={!mark.detail}>
          <StatusMark state={mark.state} word={mark.word} detail={mark.detail} className={cn("flex min-w-0 text-[13px]", STATUS_COLUMN)} />
        </Tip>
      )}
      <span className="hidden text-end text-muted-foreground tabular-nums @2xl/copies:block">{moving ? speedWords(copy) : ""}</span>
      <span className="relative flex h-6 items-center justify-end">
        <span className={cn("text-muted-foreground tabular-nums", yields("row"))}>{moving ? leftWords(copy) : ""}</span>
        <span className={cn("absolute inset-y-0 end-0 flex items-center", reveal("row", { overlay: true, row: true }))}>
          {copy.state === "clash" ? (
            <Button size="xs" variant="ghost" onClick={onAnswer}>
              Answer
            </Button>
          ) : null}
          {copy.state === "failed" || copy.state === "stopped" ? (
            <Button size="xs" variant="ghost" onClick={() => onAct("again")}>
              Retry
            </Button>
          ) : null}
          {copy.state === "running" || copy.state === "queued" || copy.state === "paused" ? (
            <Tip label={copy.state === "paused" ? "Go on" : "Pause"}>
              <Button variant="ghost" size="icon-xs" aria-label={`${copy.state === "paused" ? "Go on with" : "Pause"} ${name}`} className="text-muted-foreground" onClick={() => onAct(copy.state === "paused" ? "resume" : "pause")}>
                {copy.state === "paused" ? <Play /> : <Pause />}
              </Button>
            </Tip>
          ) : null}
          <Tip label={copyOver(copy) ? "Clear" : "Stop"}>
            <Button variant="ghost" size="icon-xs" aria-label={`${copyOver(copy) ? "Clear" : "Stop"} ${name}`} className="text-muted-foreground" onClick={() => onAct(copyOver(copy) ? "clear" : "stop")}>
              <X />
            </Button>
          </Tip>
        </span>
      </span>
    </div>
  );
}
