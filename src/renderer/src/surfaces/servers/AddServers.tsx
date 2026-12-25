import { useMemo, useState } from "react";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { Field, FieldRow } from "../../chrome/DialogField";
import { Modal, ModalBody } from "../../chrome/Modal";
import { ChoiceCombobox, TextCombobox } from "../../components/choice-combobox";
import { ChoiceSelect } from "../../components/choice-select";
import { BusyLabel, Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { StatusMark } from "../../components/ui/status";
import { Textarea } from "../../components/ui/textarea";
import { modOrCtrl } from "../../lib/keys";
import { wordsOf } from "../../lib/servers";
import { addAll, rowsFor, tryAgain, withPassword, type Adding } from "./adding";
import { jumpOf, readEntries, type Entry } from "./entries";
import { isBuilt, type ServersPartProps } from "./parts";
import { groupNamed, HOME, jumps, NONE, PASSWORD, signIns, useReach } from "./reach";
import { count, failed } from "./say";
import { page } from "./tabs";

/** Adds one server or a pasted list: the addresses, what they share, then each one's answer. */
const HINT = "One a line: user@address:port, then a name. An ssh command works too.";

/** What one line was read as, once it says more than an address. */
const readAs = (e: Entry): string => [e.user ? `${e.user} at ${e.host}` : e.host, e.port ? `port ${e.port}` : "", e.jump ? `through ${e.jump}` : ""].filter(Boolean).join(", ");

export function AddServers({ env, state, call, groupId, onClose }: Pick<ServersPartProps, "env" | "state" | "call"> & { groupId: string | null; onClose: () => void }) {
  const reach = useReach(env);
  const [text, setText] = useState("");
  const [user, setUser] = useState("root");
  const [group, setGroup] = useState(() => state.groups.find((g) => g.id === groupId)?.name ?? "");
  const [from, setFrom] = useState(HOME);
  const [picked, setPicked] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [through, setThrough] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<Adding[] | null>(null);
  const [busy, setBusy] = useState(false);

  const { entries, bad } = useMemo(() => readEntries(text), [text]);
  const keys = signIns(state, from);
  // the newest key, once there is one: what he made it for
  const signIn = picked !== null && keys.some((k) => k.value === picked) ? picked : keys[0]!.value;
  const lost = entries.find((e) => e.jump && !jumpOf(state.servers, e.jump))?.jump;
  const first = entries.find((e) => e.jump)?.jump;
  const ways = jumps(state, from);
  // what an ssh command says, until he picks one for them all
  const via = through ?? (first ? jumpOf(state.servers, first)?.id : null) ?? NONE;
  const byPassword = signIn === PASSWORD;
  const noUser = entries.some((e) => !e.user);

  const say = (index: number, said: Partial<Adding>): void => setRows((now) => now && now.map((row, i) => (i === index ? { ...row, ...said } : row)));
  const addThem = async (): Promise<void> => {
    const common = { user: user.trim(), groupId: await groupNamed(group), signIn, password, reachFrom: from || null, via: (entry: Entry) => (through ?? (entry.jump ? jumpOf(state.servers, entry.jump)?.id : null)) || null };
    const next = rowsFor(entries, state.servers, common.user);
    setRows(next);
    await addAll(next.map((row) => ({ ...row })), common, call, say);
  };
  const add = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await addThem();
    } catch (err) {
      setError(wordsOf(err));
    }
    setBusy(false);
  };

  if (rows) {
    const bads = rows.filter((r) => r.state === "failed");
    const added = rows.filter((r) => r.state === "ok");
    const drop = (): void => {
      void Promise.all(bads.flatMap((r) => (r.id ? [call("servers.remove", { id: r.id })] : []))).catch(failed("Couldn't remove them"));
    };
    return (
      <Modal title={busy ? `Adding ${rows.length === 1 ? rows[0]!.name : count(rows.length, "server")}` : rows.length === 1 ? rows[0]!.name : `${added.length} of ${rows.length} connected`} size="sm" onClose={onClose}>
        <ModalBody className="py-2">
          <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
            {rows.map((row, index) => (
              <Answer
                key={index}
                row={row}
                onAgain={async () => {
                  say(index, { state: "trying" });
                  say(index, await tryAgain(row.id!, call));
                }}
                onPassword={async (secret) => say(index, await withPassword(row.id!, secret, signIn, call))}
                onSettings={() => (onClose(), page.ask({ is: "settings", serverId: row.id! }))}
              />
            ))}
          </ul>
        </ModalBody>
        <DialogFooter
          start={
            !busy && bads.some((r) => r.id) ? (
              <Button variant="ghost" className="text-muted-foreground" onClick={() => (drop(), bads.length === rows.length ? onClose() : setRows(rows.filter((r) => r.state !== "failed")))}>
                {bads.length === 1 ? "Don't keep it" : `Don't keep the ${bads.length}`}
              </Button>
            ) : null
          }
          confirmLabel="Done"
          disabled={busy}
          closeOnConfirm
          onConfirm={onClose}
        />
      </Modal>
    );
  }
  const [only] = entries;
  return (
    <Modal title="Add servers" size="sm" busy={busy} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <ModalBody>
          <Field
            label="Addresses"
            error={bad ? `Not an address: ${bad}` : lost && !through ? `Add ${lost} first: this goes through it.` : null}
            hint={entries.length > 1 ? count(entries.length, "server") : only && (only.port || only.jump) && !only.name ? readAs(only) : HINT}
          >
            <Textarea
              autoFocus
              rows={4}
              spellCheck={false}
              autoCapitalize="off"
              value={text}
              placeholder="deploy@203.0.113.24 web-7"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !modOrCtrl(event)) return;
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }}
              className="max-h-60 resize-none font-mono text-xs leading-5"
            />
          </Field>
          <div className="flex flex-col">
            {noUser ? (
              <FieldRow label="User" description={entries.length > 1 ? "Where a line names none" : undefined}>
                <Input value={user} spellCheck={false} autoCapitalize="off" autoComplete="off" onChange={(event) => setUser(event.target.value)} className="w-48" />
              </FieldRow>
            ) : null}
            <FieldRow label="Sign in with">
              <ChoiceSelect label="Sign in with" value={signIn} onChange={setPicked} options={keys} className="w-48" />
            </FieldRow>
            {byPassword ? (
              <FieldRow label="Password">
                <Input type="password" autoComplete="off" value={password} onChange={(event) => setPassword(event.target.value)} className="w-48" />
              </FieldRow>
            ) : null}
            <FieldRow label="Group">
              <TextCombobox label="Group" value={group} onChange={setGroup} suggestions={state.groups.map((g) => g.name)} placeholder="None" className="w-48" />
            </FieldRow>
            {reach.length > 1 ? (
              <FieldRow label="Connect from">
                <ChoiceSelect label="Connect from" value={from} onChange={(next) => (setFrom(next), setThrough(null))} options={reach} className="w-48" />
              </FieldRow>
            ) : null}
            {ways.length > 1 ? (
              <FieldRow label="Go through">
                <ChoiceCombobox label="Go through" value={via} onChange={setThrough} options={ways} className="w-48" />
              </FieldRow>
            ) : null}
          </div>
          <ErrorLine error={error} />
        </ModalBody>
        <DialogFooter
          start={
            isBuilt("importing") ? (
              <Button type="button" variant="ghost" onClick={() => page.ask({ is: "import" })}>
                From SSH config…
              </Button>
            ) : null
          }
          onCancel={onClose}
          confirmLabel={entries.length > 1 ? `Add ${entries.length}` : "Add"}
          pending={busy}
          disabled={!entries.length || !!bad || (byPassword && !password) || (noUser && !user.trim()) || (!!lost && !through)}
        />
      </form>
    </Modal>
  );
}

const SAID = { waiting: ["queued", "Waiting"], trying: ["working", "Connecting"], ok: ["done", "Connected"], failed: ["failed", "Not connected"], had: ["idle", "Already here"] } as const;

/** One server's answer: what it said, whole, and the one thing that may mend it. */
function Answer({ row, onAgain, onPassword, onSettings }: { row: Adding; onAgain: () => Promise<void>; onPassword: (secret: string) => Promise<void>; onSettings: () => void }) {
  const [asks, setAsks] = useState(false);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [mark, word] = SAID[row.state];
  const login = row.code === "wrong-login" || row.code === "no-login";
  const run = (work: Promise<void>): void => {
    setBusy(true);
    void work.finally(() => setBusy(false));
  };
  return (
    <li className="flex min-w-0 flex-col gap-2 py-2.5">
      <div className="flex min-w-0 items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="m-0 truncate text-[13px] leading-5 text-foreground">{row.name}</p>
          <StatusMark state={mark} word={word} className="flex max-w-full" />
          {row.state === "failed" && row.words ? <p className="m-0 mt-0.5 ps-[22px] text-xs text-pretty text-muted-foreground [overflow-wrap:anywhere]">{row.words}</p> : null}
        </div>
        {row.state === "failed" && row.id && !asks ? (
          <div className="flex shrink-0 gap-1">
            <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={onSettings}>
              Settings…
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => (login ? setAsks(true) : run(onAgain()))}>
              {login ? "Use password…" : "Retry"}
            </Button>
          </div>
        ) : null}
      </div>
      {asks && row.state === "failed" ? (
        <form
          className="flex items-center gap-2 ps-[22px]"
          onSubmit={(event) => {
            event.preventDefault();
            if (secret && !busy) run(onPassword(secret));
          }}
        >
          <Input autoFocus type="password" autoComplete="off" aria-label={`Password for ${row.name}`} placeholder="Password" value={secret} onChange={(event) => setSecret(event.target.value)} />
          <Button type="submit" variant="secondary" disabled={!secret || busy}>
            <BusyLabel busy={busy} label="Sign in" />
          </Button>
        </form>
      ) : null}
    </li>
  );
}
