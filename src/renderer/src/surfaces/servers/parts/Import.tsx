import { useEffect, useId, useMemo, useState } from "react";
import type { ImportList, ImportTaken } from "@shared/contract-servers";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { CheckRow, FieldRow } from "../../../chrome/DialogField";
import { ChevronRight } from "../../../chrome/icons";
import { ModalBody } from "../../../chrome/Modal";
import { ChoiceSelect } from "../../../components/choice-select";
import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger, DISCLOSURE_CHEVRON } from "../../../components/ui/collapsible";
import { cn } from "../../../lib/cn";
import { LOCAL_ENVIRONMENT_ID, useEnvironmentStatus } from "../../../lib/connection";
import { SurfaceSkeleton } from "../../SurfaceSkeleton";
import type { ServersPartProps } from "../parts";
import { HOME, useReach } from "../reach";
import { countOf, lineOf } from "../said";

/**
 * Hosts taken from a computer's own ssh config (docs/agents/servers.md "13. OpenSSH fallback and import"): he picks the
 * computer and the hosts, and nothing comes in before he presses. A key is copied on his tick alone.
 */
type Host = ImportList["hosts"][number];
const addressOf = (h: Host): string => `${h.user ? `${h.user}@` : ""}${h.host}${h.port === 22 ? "" : `:${h.port}`}${h.via ? `, through ${h.via}` : ""}`;
const fresh = (list: ImportList): Host[] => list.hosts.filter((h) => !h.have);

export function Body({ env, call, onServer }: ServersPartProps) {
  const reach = useReach(env);
  const here = useEnvironmentStatus(LOCAL_ENVIRONMENT_ID)?.lastHello?.environmentId;
  // the computer he sits at, where it can hold a connection: its config is the one he wrote
  const [chosen, setChosen] = useState<string | null>(null);
  const from = chosen ?? (here && reach.some((r) => r.value === here) ? here : HOME);
  const [read, setRead] = useState<{ from: string; list: ImportList | null; error: string | null } | null>(null);
  const [turn, setTurn] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [keys, setKeys] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [taken, setTaken] = useState<ImportTaken | null>(null);
  const close = (): void => onServer(null);

  useEffect(() => {
    let gone = false;
    call("servers.import.read", { env: from || null }).then(
      (list) => {
        if (gone) return;
        // a login called git is a forge's, not a machine to work on
        setPicked(fresh(list).filter((h) => h.user !== "git").map((h) => h.configHost));
        setRead({ from, list, error: null });
      },
      (err: unknown) => void (gone || setRead({ from, list: null, error: lineOf(err) })),
    );
    return () => {
      gone = true;
    };
    // read once a computer and once a press of Retry
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, turn]);

  const now = read?.from === from ? read : null;
  const list = now?.list ?? null;
  const hosts = useMemo(() => (list ? fresh(list) : []), [list]);
  const files = new Set(hosts.filter((h) => picked.includes(h.configHost) && !h.needsOpenssh).flatMap((h) => h.keyFiles));
  const had = list ? list.hosts.length - hosts.length : 0;

  const add = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    await call("servers.import.take", { env: from || null, hosts: picked, withKeys: keys && files.size > 0 }).then(
      (answer) => (answer.left?.length ? setTaken(answer) : close()),
      (err: unknown) => setError(lineOf(err)),
    );
    setBusy(false);
  };

  if (taken)
    return (
      <>
        <ModalBody>
          <p className="m-0 text-[13px] leading-5 text-foreground">{countOf(taken.servers.length, "server")} added.</p>
          <ul className="m-0 flex max-h-80 list-none flex-col divide-y divide-border overflow-x-hidden overflow-y-auto p-0">
            {taken.left!.map((l) => (
              <li key={l.configHost} className="py-2">
                <p className="m-0 truncate text-[13px] leading-5 text-foreground">{l.configHost}</p>
                <p className="m-0 text-xs text-pretty text-muted-foreground [overflow-wrap:anywhere]">{l.words}</p>
              </li>
            ))}
          </ul>
        </ModalBody>
        <DialogFooter confirmLabel="Done" closeOnConfirm onConfirm={close} />
      </>
    );

  return (
    <>
      <ModalBody className="min-h-0">
        {reach.length > 1 ? (
          <FieldRow label="Computer">
            <ChoiceSelect label="Computer" value={from} onChange={setChosen} options={reach} className="w-48" />
          </FieldRow>
        ) : null}
        {!now ? (
          <SurfaceSkeleton kind="rows" label="Reading the SSH config" count={3} />
        ) : now.error ? (
          <div className="flex items-start justify-between gap-3">
            <ErrorLine error={now.error} />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setRead(null);
                setTurn(turn + 1);
              }}
            >
              Retry
            </Button>
          </div>
        ) : hosts.length ? (
          <Hosts hosts={hosts} had={had} picked={picked} onPicked={setPicked} />
        ) : (
          <p className="m-0 py-2 text-[13px] leading-5 text-muted-foreground">{had ? "Every host in the SSH config is here already." : "The SSH config there names no hosts."}</p>
        )}
        {files.size ? (
          <div className="flex flex-col">
            <CheckRow label={`Copy ${countOf(files.size, "private key")} into Docket`} checked={keys} onCheckedChange={setKeys} />
            {list?.own === false && !keys ? <p className="m-0 ps-6 text-xs text-pretty text-muted-foreground">Without it, each server needs a key or a password.</p> : null}
          </div>
        ) : null}
        {list?.lines?.length ? <LeftOut lines={list.lines} /> : null}
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={close} pending={busy} confirmLabel={picked.length ? `Add ${picked.length}` : "Add"} disabled={!now || !picked.length} onConfirm={() => void add()} />
    </>
  );
}

function Hosts({ hosts, had, picked, onPicked }: { hosts: readonly Host[]; had: number; picked: readonly string[]; onPicked: (names: string[]) => void }) {
  const all = hosts.every((h) => picked.includes(h.configHost));
  const label = useId();
  return (
    <div role="group" aria-labelledby={label} className="flex min-h-0 flex-col gap-1">
      <div className="flex h-7 items-center justify-between gap-2 text-xs">
        <span id={label} className="font-medium text-muted-foreground">
          Hosts
        </span>
        <span className="flex items-center gap-2 text-muted-foreground tabular-nums">
          {had ? `${had} here already` : null}
          <Button size="xs" variant="ghost" className="-me-2 text-muted-foreground" onClick={() => onPicked(all ? [] : hosts.map((h) => h.configHost))}>
            {all ? "None" : "All"}
          </Button>
        </span>
      </div>
      <div className="max-h-72 overflow-x-hidden overflow-y-auto">
        {hosts.map((h) => (
          <label key={h.configHost} className="flex h-8 min-w-0 items-center gap-2 text-[13px] leading-5 text-foreground">
            <Checkbox checked={picked.includes(h.configHost)} onCheckedChange={(on) => onPicked(on ? [...picked, h.configHost] : picked.filter((p) => p !== h.configHost))} aria-label={h.configHost} />
            <span className="max-w-[45%] shrink-0 truncate">{h.configHost}</span>
            <span className="ms-auto min-w-0 truncate text-xs text-muted-foreground tabular-nums">{addressOf(h)}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

/** What of the config is not done, and why: named, never dropped. */
function LeftOut({ lines }: { lines: NonNullable<ImportList["lines"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="focus-ring flex h-7 items-center gap-1 rounded-sm text-xs text-muted-foreground hover:text-foreground">
        <span className="tabular-nums">{countOf(lines.length, "line")} left out</span>
        <ChevronRight aria-hidden className={cn("size-3", DISCLOSURE_CHEVRON, open && "rotate-90")} />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="m-0 flex max-h-48 list-none flex-col gap-2 overflow-x-hidden overflow-y-auto p-0 pt-1">
          {lines.map((l) => (
            <li key={`${l.file}:${l.line}:${l.why}`} className="min-w-0">
              <div className="flex min-w-0 items-baseline justify-between gap-3">
                <code className="min-w-0 truncate font-mono text-xs leading-5 text-foreground">{l.text}</code>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{`${l.file.replace(/^~\/\.ssh\//, "")}:${l.line}`}</span>
              </div>
              <p className="m-0 text-xs text-pretty text-muted-foreground">{l.why}</p>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
