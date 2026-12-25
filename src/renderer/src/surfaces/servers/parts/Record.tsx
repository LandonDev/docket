import { useEffect, useEffectEvent, useState } from "react";
import type { ServerActor, ServerRecord } from "@shared/contract-servers";
import { pieces } from "@shared/servers/oddText";
import { mergeRecords, recordWords, type RecordPart } from "@shared/servers/recordWords";
import { Search } from "../../../chrome/icons";
import { Loaded } from "../../../components/bones";
import { ChoiceSelect } from "../../../components/choice-select";
import { Page, PageSection } from "../../../components/page";
import { PAGE_SCROLLER } from "../../../components/pageLayout";
import { BusyLabel, Button } from "../../../components/ui/button";
import { GroupInput, InputGroup } from "../../../components/ui/input";
import { StatusMark, type ThreadState } from "../../../components/ui/status";
import { clockTime, dayShort } from "../../../lib/duration";
import { cn } from "../../../lib/cn";
import type { ServersPartProps } from "../parts";
import { computerInLine, lineOf } from "../said";
import { threadOf, useThreadNames } from "../threads";
import { Pieces } from "../WaitCard";

type Row = ServerRecord & { env: string | null };
interface Ask {
  serverId: string;
  sessionId: string;
  find: string;
}
/** every row, whatever the select says */
const ANY = "";
const PAGE = 100;

/** The record (docs/agents/servers.md "7. Keys, access and links screens"): what ran where, by whom, found by server, thread or word. */
export function Body({ env, state, call, serverId }: ServersPartProps) {
  const [ask, setAsk] = useState<Ask>({ serverId: serverId ?? ANY, sessionId: ANY, find: "" });
  const [query, setQuery] = useState("");
  const [parts, setParts] = useState<{ of: Ask; list: RecordPart[]; missing: string[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [older, setOlder] = useState(false);
  /** the threads met so far, so one stays to be picked while another is */
  const [threads, setThreads] = useState<string[]>([]);
  const nameOf = useThreadNames(threads);

  // each computer that reaches servers writes down what ran there; home has the rest
  const from = ask.serverId ? state.servers.filter((s) => s.id === ask.serverId) : state.servers;
  const computers = [null, ...new Set(from.flatMap((s) => s.reachFrom ?? []))];
  const key = computers.join();

  const page = async (at: string | null, before?: number): Promise<RecordPart> => ({
    env: at,
    ...(await call("servers.record", {
      ...(at ? { env: at } : {}),
      ...(ask.serverId ? { serverId: ask.serverId } : {}),
      ...(ask.sessionId ? { sessionId: ask.sessionId } : {}),
      ...(ask.find ? { find: ask.find } : {}),
      ...(before === undefined ? {} : { before }),
      limit: PAGE,
    })),
  });
  const met = (list: readonly RecordPart[]) => setThreads((had) => [...new Set([...had, ...list.flatMap((p) => p.rows.flatMap((r) => threadOf(r.by) ?? []))])]);
  const read = useEffectEvent(async (still: () => boolean) => {
    const answers = await Promise.allSettled(computers.map((at) => page(at)));
    if (!still()) return;
    const list = answers.flatMap((a) => (a.status === "fulfilled" ? [a.value] : []));
    const home = answers[0]!;
    if (home.status === "rejected") return setFailed(lineOf(home.reason));
    setFailed(null);
    // what he went back to stays: a fresh first page takes the place of its own rows alone
    setParts((was) => ({
      of: ask,
      missing: computers.filter((_, i) => answers[i]!.status === "rejected").map((at) => computerInLine(at, env)),
      list: list.map((p) => {
        const had = was?.of === ask ? was.list.find((h) => h.env === p.env) : undefined;
        const last = p.rows.at(-1)?.seq ?? 0;
        return had && p.more && had.rows.some((r) => r.seq >= last) ? { env: p.env, more: had.more, rows: [...p.rows, ...had.rows.filter((r) => r.seq < last)] } : p;
      }),
    }));
    met(list);
  });
  useEffect(() => {
    const wait = setTimeout(() => setAsk((was) => (was.find === query.trim() ? was : { ...was, find: query.trim() })), 200);
    return () => clearTimeout(wait);
  }, [query]);
  // read when the ask changes, and again a moment after something was done
  const { runs, waits, terminals, transfers, keys, servers } = state;
  useEffect(() => {
    let live = true;
    void read(() => live);
    return () => void (live = false);
  }, [ask, key]);
  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => void read(() => live), 700);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [runs, waits, terminals, transfers, keys, servers]);

  const goBack = async () => {
    if (!parts) return;
    setOlder(true);
    try {
      const list = await Promise.all(
        parts.list.map(async (p) => {
          if (!p.more) return p;
          const next = await page(p.env, p.rows.at(-1)?.seq);
          return { env: p.env, more: next.more, rows: [...p.rows, ...next.rows] };
        }),
      );
      setParts((was) => (was?.of === parts.of ? { ...parts, list } : was));
      met(list);
    } catch (err) {
      setFailed(lineOf(err));
    }
    setOlder(false);
  };

  const narrowed = !!(ask.serverId || ask.sessionId || ask.find);
  const merged = parts ? mergeRecords(parts.list) : null;
  const serverName = (id: string | null) => (id ? (state.servers.find((s) => s.id === id)?.name ?? "A removed server") : "");
  const who = (by: ServerActor) => (by.who === "owner" ? "You" : by.who === "service" ? "Docket" : nameOf(by.sessionId));
  return (
    <div className={PAGE_SCROLLER}>
      <Page title="Record" width="table">
        <div className="flex flex-wrap items-center gap-2">
          <InputGroup leading={<Search aria-hidden className="size-4" />} className="min-w-48 flex-1">
            <GroupInput aria-label="Find in the record" placeholder="Find a command, a path or a name" value={query} onChange={(event) => setQuery(event.target.value)} />
          </InputGroup>
          <ChoiceSelect label="Server" value={ask.serverId} onChange={(next) => setAsk((was) => ({ ...was, serverId: next }))} options={[{ value: ANY, label: "All servers" }, ...state.servers.map((s) => ({ value: s.id, label: s.name }))]} className="w-44" />
          <ChoiceSelect label="Thread" value={ask.sessionId} onChange={(next) => setAsk((was) => ({ ...was, sessionId: next }))} options={[{ value: ANY, label: "You and all threads" }, ...threads.map((id) => ({ value: id, label: nameOf(id) }))]} className="w-52" />
        </div>
        <Loaded
          id="servers:record"
          label="Loading the record"
          data={merged}
          sample={SAMPLE}
          failed={
            failed && !parts ? (
              <div className="flex items-center gap-3 text-[13px] text-destructive">
                <span className="min-w-0 text-pretty">{failed}</span>
                <Button size="sm" variant="secondary" onClick={() => void read(() => true)}>
                  Retry
                </Button>
              </div>
            ) : null
          }
        >
          {({ rows, more }) =>
            rows.length ? (
              <div className="flex flex-col gap-6">
                {parts?.missing.length ? <p className="text-xs text-pretty text-muted-foreground">What ran from {parts.missing.join(" and ")} is not here: it is out of reach.</p> : null}
                {daysOf(rows).map((day) => (
                  <PageSection key={day.name} title={day.name}>
                    <ul className="flex flex-col divide-y divide-border">
                      {day.rows.map((row) => (
                        <Line key={`${row.env ?? ""}:${row.seq}`} row={row} server={serverName(row.serverId)} who={who(row.by)} />
                      ))}
                    </ul>
                  </PageSection>
                ))}
                {more ? (
                  <Button size="sm" variant="secondary" className="self-start" disabled={older} onClick={() => void goBack()}>
                    <BusyLabel busy={older} label="Show earlier" />
                  </Button>
                ) : null}
              </div>
            ) : (
              <p className="py-2 text-[13px] text-muted-foreground">{narrowed ? "Nothing matches" : "Nothing yet"}</p>
            )
          }
        </Loaded>
      </Page>
    </div>
  );
}

const OUTCOME: Partial<Record<ServerRecord["outcome"], { state: ThreadState; word: string }>> = {
  failed: { state: "failed", word: "Failed" },
  refused: { state: "stopped", word: "Refused" },
  asked: { state: "waiting", word: "Asked you" },
  allowed: { state: "done", word: "You allowed it" },
};
/** Past this a row folds, so one long script does not push the day away. */
const LONG = 240;

/** What was done, over where and by whom on a phone's width; in columns where there is room. */
function Line({ row, server, who }: { row: Row; server: string; who: string }) {
  const [open, setOpen] = useState(false);
  const { did, what, code } = recordWords(row);
  const outcome = OUTCOME[row.outcome];
  const long = what.length > LONG || what.split("\n").length > 4;
  return (
    <li className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 py-2 text-[13px] leading-5 @[44rem]/page:grid-cols-[4.5rem_minmax(0,1fr)_9rem_12rem]">
      <time dateTime={new Date(row.at).toISOString()} className="text-end text-xs leading-5 text-muted-foreground tabular-nums">
        {clockTime(row.at)}
      </time>
      <div className="min-w-0">
        <p className={cn("text-foreground [overflow-wrap:anywhere]", long && !open && "line-clamp-3")}>
          {did ? <span>{did} </span> : null}
          {code ? (
            <code className="font-mono text-xs whitespace-pre-wrap">
              <Pieces all={pieces(what, row.act === "servers.terminal.type")} />
            </code>
          ) : (
            what
          )}
        </p>
        {long ? (
          <Button size="xs" variant="ghost" className="-ms-2 text-muted-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Show less" : "Show all"}
          </Button>
        ) : null}
        {outcome ? <StatusMark state={outcome.state} word={outcome.word} className="flex" /> : null}
        {row.why ? <p className="ps-5.5 text-xs text-pretty text-muted-foreground [overflow-wrap:anywhere]">{row.why}</p> : null}
      </div>
      <span className="col-start-2 truncate text-muted-foreground @[44rem]/page:col-start-3">{server}</span>
      <span className="col-start-2 truncate text-muted-foreground @[44rem]/page:col-start-4">{who}</span>
    </li>
  );
}

export function daysOf<T extends { at: number }>(rows: readonly T[], now = Date.now()): { name: string; rows: T[] }[] {
  const days: { name: string; rows: T[] }[] = [];
  const today = new Date(now).toDateString();
  for (const row of rows) {
    const name = new Date(row.at).toDateString() === today ? "Today" : dayShort(row.at, now);
    const last = days.at(-1);
    if (last?.name === name) last.rows.push(row);
    else days.push({ name, rows: [row] });
  }
  return days;
}

const SAMPLE: { rows: Row[]; more: boolean } = {
  more: false,
  rows: ["systemctl status shop-api --no-pager", "uptime", "journalctl -u shop-api -n 200 --no-pager", "df -h /", "tail -n 50 /var/log/nginx/error.log"].map((what, i) => ({
    env: null, seq: 5 - i, at: 0, by: { who: "owner", via: null }, act: "servers.run", serverId: null, what, outcome: "ok" as const,
  })),
};
