import { useState, type ReactNode } from "react";
import { drawnRows, READY_FIX_METHODS, type Readiness, type ReadyFix, type ReadyRow, type ReadyState } from "@server/shared/readiness";
import { PageRow, PageSection } from "../../../components/page";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "../../../components/ui/sheet";
import { BusyLabel, Button } from "../../../components/ui/button";
import { StatusMark, type ThreadState } from "../../../components/ui/status";
import { refusalWords } from "../../../lib/settingsHome";
import { STATE_LINE } from "../../../work/connections/FirstCheckBones";
import type { Host } from "../parts/hostRpc";
import { SettingRow, SettingSection } from "../parts/SettingRow";
import { SectionRead, lacksMethod, useComputerRead } from "./read";
import { GitHubSignIn } from "./GitHubSignIn";
import type { CloneAllResult } from "@server/shared/wireSchemas";
import { cloneError, cloneFailures } from "./cloneResult";
import type { GhLogin, ToolResult } from "@server/shared/tools";

/** The mark a row's state takes, as Connections marks its rows: a fact that is neither ready nor his says its own word. */
export function readyMark(row: Pick<ReadyRow, "state" | "word">): { state: ThreadState; word: string } {
  const marks: Record<ReadyState, { state: ThreadState; word: string }> = {
    ready: { state: "done", word: "Ready" },
    needs: { state: "waiting", word: "Needs you" },
    none: { state: "idle", word: row.word ?? "None" },
    unknown: { state: "failed", word: "Not checked" },
  };
  return marks[row.state];
}

/**
 * Ready for work (src/shared/readiness.ts, `host.readiness`): what this computer has and lacks to run threads with
 * nobody at it, a row a check in the order its platform names, each a mark and one line. A fix that works from afar
 * is the row's one press, offered where this key may send it; where macOS needs hands the line says where to click.
 * The GitHub sign-in's press opens its code on this window (GitHubSignIn.tsx); a tool's Install answers with what it
 * did, and one it could not install says why under the row. A row another section of the page holds (the keeper's switch) is not drawn twice. What is ready stands behind one
 * row, "N checks ready", whose sheet lists it, so the section shows what needs him. A key that may not read it, or a
 * computer on a Docket from before the read, has no section.
 */
export function Ready({ host, rows }: { host: Host; rows: "here" | "pc" }) {
  const may = host.may("host.readiness");
  const read = useComputerRead<Readiness>(host, "host.readiness", { skip: !may });
  const [open, setOpen] = useState(false);
  if (!may || (read.value === undefined && lacksMethod(read.error))) return null;
  return (
    <SettingSection of={`${rows}.ready`} className="[--status-word:6rem]">
      <SectionRead read={read} computer={host.environmentId} rows={4}>
        {(value) => {
          const drawn = drawnRows(value);
          const ready = drawn.filter((row) => row.state === "ready");
          return (
            <>
              {drawn
                .filter((row) => row.state !== "ready")
                .map((row) => (
                  <ReadyLine key={row.check} host={host} row={row} onDone={read.retry} />
                ))}
              {ready.length ? <SettingRow id={`${rows}.readyAll`} vars={{ n: ready.length }} onOpen={() => setOpen(true)} openLabel="Checks that are ready" /> : null}
              <Sheet open={open} onOpenChange={setOpen}>
                <SheetContent side="right" data-ready-sheet="">
                  <SheetHeader>
                    <SheetTitle>Ready</SheetTitle>
                  </SheetHeader>
                  <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-5 pb-5">
                    <PageSection className="[--status-word:6rem]">
                      {ready.map((row) => (
                        <ReadyLine key={row.check} host={host} row={row} onDone={read.retry} />
                      ))}
                    </PageSection>
                  </div>
                </SheetContent>
              </Sheet>
            </>
          );
        }}
      </SectionRead>
    </SettingSection>
  );
}

function ReadyLine({ host, row, onDone }: { host: Host; row: ReadyRow; onDone: () => void }) {
  const mark = readyMark(row);
  const { press, error } = useFixPress(host, pressable(host, [row]), onDone);
  return (
    <PageRow
      data-ready={row.check}
      title={row.title}
      description={<StatusMark className={STATE_LINE} state={mark.state} word={mark.word} detail={row.line} />}
      error={error ?? undefined}
    >
      {press}
    </PageRow>
  );
}

/** The fixes of these rows this window may press: a method of `READY_FIX_METHODS`, where this key may send it. */
export const pressable = (host: Host, rows: readonly ReadyRow[]): ReadyFix[] =>
  rows.flatMap((row) => (row.fix && (READY_FIX_METHODS as readonly string[]).includes(row.fix.method) && host.may(row.fix.method, row.fix.params) ? [row.fix] : []));

/**
 * A row's one press, here and on the setup checklist (SetupRun.tsx): the first fix's verb, spinning while the computer
 * works. Several fixes run in turn (the checklist's Tools: one Install for each missing tool). The GitHub sign-in opens
 * its card on this window; a tool's Install that left no tool says why, under the row. `press` is null with no fix.
 */
export function useFixPress(host: Host, fixes: readonly ReadyFix[], onDone: () => void): { press: ReactNode; error: string | null } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signIn, setSignIn] = useState(false);
  const first = fixes[0];
  if (!first) return { press: null, error };
  const run = async (): Promise<void> => {
    if (first.method === "host.gh.login" && !first.setupGit) return setSignIn(true);
    setBusy(true);
    setError(null);
    const failed: string[] = [];
    let refresh = false;
    for (const fix of fixes) {
      const line = await host.request<unknown>(fix.method, fix.params).then(
        (answer) => {
          if (fix.method === "project.cloneAll") {
            refresh = true;
            return cloneFailures(answer as CloneAllResult);
          }
          if (fix.method === "host.gh.login") {
            const login = answer as GhLogin;
            if (login.state === "waiting") setSignIn(true);
            if (login.state === "done" && login.gitSetupFailed) {
              refresh = true;
              return "Git setup failed. Check that git is installed and try again.";
            }
          }
          return fix.method === "host.tools.install" && !installed(answer as ToolResult) ? (answer as ToolResult).line : null;
        },
        (err: unknown) => fix.method === "project.cloneAll" ? cloneError(err) : refusalWords(err),
      );
      if (line) failed.push(fixes.length > 1 && typeof fix.params.tool === "string" ? `${fix.params.tool}: ${line}` : line);
    }
    setBusy(false);
    if (failed.length) setError(failed.join(" · "));
    // A press that did anything reads again: one tool of two installed is a row that moved.
    if (refresh || failed.length < fixes.length) onDone();
  };
  const press = (
    <>
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run()}>
        <BusyLabel busy={busy} label={first.label} />
      </Button>
      {signIn ? (
        <GitHubSignIn
          host={host}
          onClose={(signedIn) => {
            setSignIn(false);
            if (signedIn) onDone();
          }}
        />
      ) : null}
    </>
  );
  return { press, error };
}

/** An install that left the tool there; one listed or failed says its line under the row. */
const installed = (answer: ToolResult): boolean => answer.state === "installed" || answer.state === "present";
