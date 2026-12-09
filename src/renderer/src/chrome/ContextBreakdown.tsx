import { COMPACTING_WORDS } from "@shared/statusWords";
import { BusyLabel, Button } from "../components/ui/button";
import { Region } from "../components/bones";
import { Spinner } from "../components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { useState } from "react";
import type { ContextCategory, ContextRead, ContextReading } from "../lib/contextCache";
import { COMPACT_WORDS, formatTokens, type CompactState, type ContextUsage } from "../lib/contextUsage";

const LIST_ROWS = 6;

/**
 * The popover's body: the head line, what compaction is doing, the
 * harness's categories largest first, each list (memory files, MCP tools)
 * under the category it details so no total is said twice, and Compact.
 * The live total heads it; the breakdown is the last settled reading, its
 * rows in bones from a sample until the first one lands, and one line
 * mid-turn when there is none yet. A read that did not answer says so in one
 * red line with Retry, under the rows it keeps; a host that answered with no
 * breakdown says that, quietly, in the rows' place. Bones are for a read
 * still out, never for one that failed.
 */
export function ContextBreakdown({
  reading,
  read = null,
  onRetry,
  usage,
  busy = false,
  compacting = false,
  compact,
}: {
  reading: ContextReading | null;
  /** How the last read went (lib/contextCache.ts `read`): it did not answer, or it answered with nothing. */
  read?: ContextRead;
  onRetry?: () => Promise<void>;
  usage?: ContextUsage;
  busy?: boolean;
  compacting?: boolean;
  /** The Compact on offer (`compactState`): "Compact", "Queue compact", or "Compact queued" with Cancel. Absent: no foot. */
  compact?: { state: CompactState; onPress: () => void; pending?: boolean };
}) {
  const total = usage?.used ?? reading?.totalTokens ?? 0;
  const max = usage?.window ?? reading?.maxTokens ?? 0;
  const categories = (reading?.categories ?? []).filter((c) => c.tokens > 0).sort((a, b) => b.tokens - a.tokens);
  const lists = reading ? breakdownLists(reading) : [];
  const listOf = (name: string) => lists.find((l) => l.title.toLowerCase() === name.trim().toLowerCase());
  // A list whose category the harness did not send stands on its own after them.
  const loose = lists.filter((l) => !categories.some((c) => listOf(c.name) === l));
  return (
    <div className="flex flex-col gap-4" data-context-breakdown>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[13px] font-medium text-foreground">Context</span>
        <span className="text-xs tabular-nums text-muted-foreground">
          {max ? `${formatTokens(total)} of ${formatTokens(max)}` : formatTokens(total)}
        </span>
      </div>
      {compacting ? (
        <div className="-mt-2 flex items-center gap-2 text-[13px] text-muted-foreground">
          <Spinner className="size-3.5" aria-hidden />
          {COMPACTING_WORDS}
        </div>
      ) : null}
      {!reading && busy ? (
        <p className="text-xs text-muted-foreground">Breakdown after this turn</p>
      ) : !reading && read === "failed" ? null : !reading && read === "none" ? (
        <p className="text-xs text-muted-foreground" data-context-none>
          No breakdown for this thread yet
        </p>
      ) : !reading || categories.length > 0 ? (
        <Region
          loading={!reading}
          label="Loading the breakdown"
          bones={() => (
            <div data-context-loading>
              <CategoryRows categories={SAMPLE_CATEGORIES} listOf={() => undefined} />
            </div>
          )}
        >
          <CategoryRows categories={categories} listOf={listOf} />
        </Region>
      ) : null}
      {read === "failed" && !busy ? <ReadFailed onRetry={onRetry} /> : null}
      {loose.map((list) => (
        <div key={list.title} className="flex flex-col" data-context-list={list.title}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
            <span className="font-medium">{list.title}</span>
            <span className="tabular-nums">{formatTokens(list.rows.reduce((n, r) => n + r.tokens, 0))}</span>
          </div>
          <ListRows list={list} />
        </div>
      ))}
      {compact ? (
        <div className="-mb-1 -me-2.5 flex items-center justify-end gap-2">
          {compact.state === "queued" ? <span className="text-[13px] text-muted-foreground">{COMPACT_WORDS.queued.label}</span> : null}
          <Button variant="ghost" size="sm" onClick={compact.onPress} disabled={compact.pending} className="font-normal">
            {compact.state === "queued" ? "Cancel" : COMPACT_WORDS[compact.state].label}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The breakdown's read did not answer: one red line with Retry, which spins until its read settles. */
function ReadFailed({ onRetry }: { onRetry?: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const retry = (): void => {
    if (busy || !onRetry) return;
    setBusy(true);
    void onRetry().finally(() => setBusy(false));
  };
  return (
    <div className="-my-1 flex min-h-6 items-center gap-2" data-context-failed>
      <span role="alert" className="min-w-0 flex-1 text-xs text-destructive">
        Couldn't load the breakdown
      </span>
      {onRetry ? (
        <Button variant="ghost" size="xs" className="-me-2 shrink-0" onClick={retry} disabled={busy} aria-busy={busy || undefined}>
          <BusyLabel busy={busy} label="Retry" />
        </Button>
      ) : null}
    </div>
  );
}

/** What the breakdown's bones are drawn from, largest first: nobody reads the words, their lengths give the rows
 *  their shape. No list under a row: whether a reading has one is not known. */
const SAMPLE_CATEGORIES: readonly ContextCategory[] = [
  { name: "Messages", tokens: 51_600 },
  { name: "System tools", tokens: 14_800 },
  { name: "System prompt", tokens: 3_100 },
];

/** The harness's categories, each with the list that details it under it. */
function CategoryRows({ categories, listOf }: { categories: readonly ContextCategory[]; listOf: (name: string) => BreakdownListData | undefined }) {
  return (
    <div className="flex flex-col" data-context-categories>
      {categories.map((c) => {
        const list = listOf(c.name);
        return (
          <div key={c.name} data-context-category={c.name}>
            <div className="flex h-6 items-center justify-between gap-3 text-[13px]">
              <span className="min-w-0 truncate text-muted-foreground">{c.name}</span>
              <span className="shrink-0 tabular-nums text-foreground">{formatTokens(c.tokens)}</span>
            </div>
            {list ? <ListRows list={list} /> : null}
          </div>
        );
      })}
    </div>
  );
}

type BreakdownListData = { title: string; rows: { key: string; label: string; tokens: number; tip?: string }[] };

/** The reading's two lists, by the names the harness gives their categories. */
function breakdownLists(reading: ContextReading): BreakdownListData[] {
  const lists: BreakdownListData[] = [
    {
      title: "Memory files",
      rows: (reading.memoryFiles ?? []).map((m) => ({ key: m.path, label: memoryLabel(m.path), tokens: m.tokens, tip: m.path })),
    },
    {
      title: "MCP tools",
      rows: (reading.mcpTools ?? []).map((t) => ({
        key: `${t.server}/${t.name}`,
        label: t.server ? `${t.server}/${mcpToolName(t.name, t.server)}` : t.name,
        tokens: t.tokens,
      })),
    },
  ];
  return lists.filter((l) => l.rows.length > 0);
}

/** A list's rows, one step in: at most six, largest first, then "+N more". */
function ListRows({ list }: { list: BreakdownListData }) {
  const sorted = [...list.rows].sort((a, b) => b.tokens - a.tokens);
  const shown = sorted.slice(0, LIST_ROWS);
  return (
    <div className="flex flex-col ps-3" data-context-rows={list.title}>
      {shown.map((r) => {
        const row = (
          <div key={r.key} className="flex h-6 items-center justify-between gap-3 text-xs">
            {/* One face for both lists: a tool and a memory file are names here, not code. */}
            <span className="min-w-0 truncate text-muted-foreground">{r.label}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{formatTokens(r.tokens)}</span>
          </div>
        );
        // A memory file's path is its tooltip alone, never its words.
        return r.tip ? (
          <Tooltip key={r.key}>
            <TooltipTrigger render={row} />
            <TooltipContent side="left">{r.tip}</TooltipContent>
          </Tooltip>
        ) : (
          row
        );
      })}
      {sorted.length > shown.length ? (
        <div className="flex h-6 items-center text-xs text-muted-foreground">+{sorted.length - shown.length} more</div>
      ) : null}
    </div>
  );
}

/** `mcp__server__tool` reads as `tool` beside its server. */
function mcpToolName(name: string, server: string): string {
  const prefix = `mcp__${server}__`;
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/** A memory file by its name and where it applies, never its path: "CLAUDE.md, user" for one under a
 *  CLI's home folder (~/.claude), else "CLAUDE.md, docs", the folder it sits in. */
export function memoryLabel(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  const file = parts.at(-1) ?? path;
  if (parts.slice(0, -1).some((part) => /^\.(claude|codex|cursor|config)$/.test(part))) return `${file}, user`;
  const folder = parts.at(-2);
  return folder ? `${file}, ${folder}` : file;
}
