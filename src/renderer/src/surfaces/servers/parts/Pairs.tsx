import { useState } from "react";
import type { Server, ServerPair } from "@shared/contract-servers";
import { PairAliasSchema, PairCommandSchema, ServerHostSchema } from "@shared/contract-servers";
import { aliasFor } from "@shared/servers/rules";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { confirmAction } from "../../../chrome/confirmQueue";
import { CheckRow, Field } from "../../../chrome/DialogField";
import { MoreHorizontal } from "../../../chrome/icons";
import { RowsMenu } from "../../../chrome/menuRows";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { ChoiceCombobox } from "../../../components/choice-combobox";
import { PageRow, PageSection } from "../../../components/page";
import { Button } from "../../../components/ui/button";
import { GroupInput, Input, InputGroup } from "../../../components/ui/input";
import { StatusMark } from "../../../components/ui/status";
import { copyText } from "../../../lib/clipboard";
import { codeOf } from "../../../lib/servers";
import type { ServersPartProps } from "../parts";
import { lineOf } from "../said";
import { failed } from "../say";

/**
 * The lasting links of one server (docs/agents/servers.md "11. Links between servers"): those it signs in over, and
 * those that let another in. One link is a row in both servers' settings, tested and removed from either.
 */
export function Body({ state, call, serverId }: ServersPartProps) {
  const [linking, setLinking] = useState(false);
  const server = state.servers.find((s) => s.id === serverId);
  if (!server) return null;
  const out = state.pairs.filter((p) => p.fromId === server.id);
  const into = state.pairs.filter((p) => p.toId === server.id);
  const others = state.servers.filter((s) => s.id !== server.id && !out.some((p) => p.toId === s.id));
  const name = (id: string): string => state.servers.find((s) => s.id === id)?.name ?? "A removed server";
  const row = (p: ServerPair) => <Link key={p.id} pair={p} from={name(p.fromId)} to={name(p.toId)} here={p.fromId === server.id ? "from" : "to"} call={call} />;
  return (
    <>
      <PageSection
        title="Can sign in to"
        action={
          others.length ? (
            <Button size="sm" variant="ghost" onClick={() => setLinking(true)}>
              Link…
            </Button>
          ) : null
        }
      >
        {out.map(row)}
        {out.length ? null : <p className="py-2 text-xs text-muted-foreground">No servers</p>}
      </PageSection>
      {into.length ? <PageSection title="Lets in">{into.map(row)}</PageSection> : null}
      {linking ? <LinkDialog server={server} others={others} taken={out.map((p) => p.alias)} call={call} onClose={() => setLinking(false)} /> : null}
    </>
  );
}

/** What it types on the first, and what the second holds it to. */
function factsOf(p: ServerPair, here: "from" | "to"): string {
  const held = [p.onlyFrom ? `only from ${p.onlyFrom}` : "", p.command ? `only to run ${p.command}` : ""].filter(Boolean).join(", ");
  if (here === "from") return held ? `ssh ${p.alias}, ${held}` : `ssh ${p.alias}`;
  return held && `${held[0]!.toUpperCase()}${held.slice(1)}`;
}

type Doing = "testing" | "works" | null;
function Link({ pair, from, to, here, call }: { pair: ServerPair; from: string; to: string; here: "from" | "to"; call: ServersPartProps["call"] }) {
  const [doing, setDoing] = useState<Doing>(null);
  const [error, setError] = useState<string | null>(null);
  // a key an end could not be reached to take off: his next Remove may leave it for later
  const [stuck, setStuck] = useState(false);
  const other = here === "from" ? to : from;
  // two servers may sign in to each other, each a row here
  const name = here === "from" ? `Link to ${to}` : `Link from ${from}`;
  const test = (): void => {
    setDoing("testing");
    setError(null);
    call("servers.pairs.test", { id: pair.id }).then(
      (now) => setDoing(now.state === "ready" ? "works" : null),
      (err: unknown) => (setDoing(null), setError(lineOf(err))),
    );
  };
  const remove = (): void =>
    void confirmAction({
      title: `Stop ${from} signing in to ${to}?`,
      body: stuck ? "Docket takes what is left of its key off once it reaches that server." : "Its key comes off both servers.",
      action: stuck ? "Remove anyway" : "Remove",
      danger: true,
      run: () =>
        call("servers.pairs.remove", { id: pair.id, ...(stuck ? { anyway: true } : {}) }).then(
          () => {},
          (err: unknown) => {
            // gone from the other server's settings meanwhile
            if (codeOf(err) === "not-found") return;
            setStuck(true);
            throw new Error(lineOf(err));
          },
        ),
    });
  return (
    <PageRow title={other} description={factsOf(pair, here) || undefined} error={doing === "testing" ? null : (pair.error ?? error)}>
      {pair.state === "making" ? <StatusMark state="working" word="Linking" /> : doing ? <StatusMark state={doing === "testing" ? "working" : "done"} word={doing === "testing" ? "Testing" : "Works"} /> : null}
      <RowsMenu
        label={name}
        align="end"
        rows={[
          ...(here === "from" ? [{ kind: "item", id: "copy", label: `Copy ssh ${pair.alias}` } as const] : []),
          { kind: "item", id: "test", label: "Test", disabled: doing === "testing" },
          { kind: "sep" },
          { kind: "item", id: "remove", label: stuck ? "Remove anyway…" : "Remove…", danger: true },
        ]}
        onPick={(id) => (id === "copy" ? void copyText(`ssh ${pair.alias}`).catch(failed("Couldn't copy it")) : id === "test" ? test() : remove())}
        trigger={
          <Button size="icon-sm" variant="ghost" aria-label={name} disabled={pair.state === "making"} className="text-muted-foreground">
            <MoreHorizontal />
          </Button>
        }
      />
    </PageRow>
  );
}

function LinkDialog({ server, onClose, ...rest }: { server: Server; others: Server[]; taken: readonly string[]; call: ServersPartProps["call"]; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Let ${server.name} sign in to another server`} size="sm" busy={busy} onClose={onClose}>
      <LinkForm {...rest} from={server} busy={busy} setBusy={setBusy} onClose={onClose} />
    </Modal>
  );
}
function LinkForm({ from, others, taken, call, busy, setBusy, onClose }: { from: Server; others: Server[]; taken: readonly string[]; call: ServersPartProps["call"]; busy: boolean; setBusy: (busy: boolean) => void; onClose: () => void }) {
  const close = useModalClose();
  const [toId, setToId] = useState(others[0]!.id);
  const to = others.find((s) => s.id === toId) ?? others[0]!;
  const usual = aliasFor(to.name, taken);
  const [alias, setAlias] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [onlyFrom, setOnlyFrom] = useState(false);
  const [command, setCommand] = useState("");
  const [error, setError] = useState<string | null>(null);
  const bad = {
    alias: alias && !PairAliasSchema.safeParse(alias).success ? "Small letters, digits and dashes" : taken.includes(alias) ? "Another link has this name" : null,
    host: host && !ServerHostSchema.safeParse(host).success ? "Not an address" : null,
    port: port && !(/^\d{1,5}$/.test(port) && +port >= 1 && +port <= 65535) ? "1 to 65535" : null,
    command: command.trim() && !PairCommandSchema.safeParse(command).success ? "One line, with no backslash at its end" : null,
  };
  const wrong = Object.values(bad).some(Boolean);
  const link = async () => {
    setBusy(true);
    setError(null);
    const why = await call("servers.pairs.add", {
      fromId: from.id,
      toId: to.id,
      alias: alias || usual,
      ...(host ? { host } : {}),
      ...(port ? { port: +port } : {}),
      ...(onlyFrom ? { onlyFrom } : {}),
      ...(command.trim() ? { command: command.trim() } : {}),
    }).then(() => null, lineOf);
    setBusy(false);
    if (why !== null) setError(why);
    else close?.(onClose);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && !wrong) void link();
      }}
    >
      <ModalBody>
        <Field label="Server">
          <ChoiceCombobox label="Server" value={to.id} onChange={setToId} options={others.map((s) => ({ value: s.id, label: s.name }))} className="w-full" />
        </Field>
        <Field label="Command" error={bad.alias}>
          <CommandInput value={alias} placeholder={usual} onChange={setAlias} />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)_5rem] items-start gap-2">
          <Field label={`Address from ${from.name}`} error={bad.host}>
            <Input value={host} placeholder={to.host} spellCheck={false} autoCapitalize="off" onChange={(event) => setHost(event.target.value.trim())} />
          </Field>
          <Field label="Port" error={bad.port}>
            <Input value={port} placeholder={String(to.port)} inputMode="numeric" className="tabular-nums" onChange={(event) => setPort(event.target.value.trim())} />
          </Field>
        </div>
        <Field label="Only to run" error={bad.command}>
          <Input value={command} placeholder="Any command" spellCheck={false} autoCapitalize="off" onChange={(event) => setCommand(event.target.value)} />
        </Field>
        <CheckRow label={`Only from ${from.name}’s own address`} checked={onlyFrom} onCheckedChange={setOnlyFrom} />
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={onClose} pending={busy} confirmLabel="Link" disabled={wrong} />
    </form>
  );
}
/** `ssh` and the name he gives it: what he will type there. */
function CommandInput({ value, onChange, ...rest }: { value: string; onChange: (value: string) => void; placeholder: string; id?: string }) {
  return (
    <InputGroup leading={<span className="text-[13px]">ssh</span>}>
      <GroupInput {...rest} value={value} spellCheck={false} autoCapitalize="off" onChange={(event) => onChange(event.target.value.trim())} />
    </InputGroup>
  );
}
