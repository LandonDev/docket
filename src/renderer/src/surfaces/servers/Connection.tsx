import { useState } from "react";
import type { Server, ServerPatch } from "@shared/contract-servers";
import { ServerHostSchema, ServerUserSchema } from "@shared/contract-servers";
import { movesServer } from "@shared/servers/rules";
import { Field } from "../../chrome/DialogField";
import { ChoiceCombobox, TextCombobox } from "../../components/choice-combobox";
import { ChoiceSelect } from "../../components/choice-select";
import { BusyLabel, Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { StatusMark } from "../../components/ui/status";
import { wordsOf } from "../../lib/servers";
import type { ServersPartProps } from "./parts";
import { authOf, groupNamed, HOME, jumps, NONE, PASSWORD, signInOf, signIns, useReach } from "./reach";

/** Where a server is and how it is signed in to. A change that points it elsewhere is tried as it is saved. */
type Said = { state: "working" | "done" | "failed"; words: string | null } | null;

export function Connection({ server, env, state, call }: { server: Server } & Pick<ServersPartProps, "env" | "state" | "call">) {
  const reach = useReach(env);
  const groupName = state.groups.find((g) => g.id === server.groupId)?.name ?? "";
  const saved = {
    name: server.name,
    host: server.host,
    user: server.user,
    port: String(server.port),
    group: groupName,
    from: server.reachFrom ?? HOME,
    via: server.via ?? NONE,
    signIn: signInOf(server.auth),
    startIn: server.startIn ?? "",
    password: "",
  };
  // what he changed and has not saved, over the row as it is now
  const [edits, setEdits] = useState<Partial<typeof saved>>({});
  const [said, setSaid] = useState<Said>(null);
  const now = { ...saved, ...edits };
  const set = (key: keyof typeof saved) => (value: string): void => {
    setSaid(null);
    setEdits((was) => {
      const next = { ...was };
      if (value === saved[key]) delete next[key];
      else next[key] = value;
      return next;
    });
  };
  const port = Number(now.port);
  const errors = {
    name: now.name.trim() ? null : "A server needs a name",
    host: ServerHostSchema.safeParse(now.host).success ? null : "Not an address",
    user: ServerUserSchema.safeParse(now.user).success ? null : "Not a user",
    port: /^\d+$/.test(now.port) && port >= 1 && port <= 65535 ? null : "1 to 65535",
  };
  const changed = Object.keys(edits).length > 0;
  const bad = Object.values(errors).some(Boolean);
  const patch: ServerPatch = {
    ...("name" in edits ? { name: now.name.trim() } : {}),
    ...("host" in edits ? { host: now.host.trim() } : {}),
    ...("user" in edits ? { user: now.user.trim() } : {}),
    ...("port" in edits ? { port } : {}),
    ...("from" in edits ? { reachFrom: now.from || null } : {}),
    ...("via" in edits ? { via: now.via || null } : {}),
    ...("signIn" in edits ? { auth: authOf(now.signIn, server.auth) } : {}),
    ...("startIn" in edits ? { startIn: now.startIn.trim() || null } : {}),
  };
  const moves = !bad && movesServer(server, patch);
  const busy = said?.state === "working";
  const keys = signIns(state, now.from);
  const ways = jumps(state, now.from, server.id);

  const test = async (): Promise<void> => {
    setSaid({ state: "working", words: null });
    const answer = await call("servers.test", { id: server.id });
    setSaid(answer.ok ? { state: "done", words: answer.facts?.os ?? null } : { state: "failed", words: answer.error?.words ?? null });
  };
  const save = async (): Promise<void> => {
    const groupId = "group" in edits ? { groupId: await groupNamed(now.group) } : {};
    if (Object.keys(patch).length || "group" in edits) await call("servers.save", { id: server.id, patch: { ...patch, ...groupId } });
    if (now.password) await call("servers.secret.set", { of: { at: "server", id: server.id }, secret: now.password, keep: true });
    setEdits({});
    if (moves || "signIn" in edits || now.password) await test();
    else setSaid(null);
  };
  const press = (work: () => Promise<void>): void => {
    if (busy) return;
    setSaid({ state: "working", words: null });
    void work().catch((err: unknown) => setSaid({ state: "failed", words: wordsOf(err) }));
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!bad) press(changed ? save : test);
      }}
    >
      <Field label="Name" error={errors.name}>
        <Input value={now.name} spellCheck={false} onChange={(event) => set("name")(event.target.value)} />
      </Field>
      <div className="grid grid-cols-[minmax(0,1fr)_7rem_5rem] items-start gap-2">
        <Field label="Address" error={errors.host}>
          <Input value={now.host} spellCheck={false} autoCapitalize="off" onChange={(event) => set("host")(event.target.value.trim())} />
        </Field>
        <Field label="User" error={errors.user}>
          <Input value={now.user} spellCheck={false} autoCapitalize="off" onChange={(event) => set("user")(event.target.value.trim())} />
        </Field>
        <Field label="Port" error={errors.port}>
          <Input value={now.port} inputMode="numeric" onChange={(event) => set("port")(event.target.value.trim())} className="tabular-nums" />
        </Field>
      </div>
      <div className="grid grid-cols-2 items-start gap-x-2 gap-y-4">
        <Field label="Sign in with">
          <ChoiceSelect label="Sign in with" value={keys.some((k) => k.value === now.signIn) ? now.signIn : ""} onChange={set("signIn")} options={keys.some((k) => k.value === now.signIn) ? keys : [{ value: "", label: "Pick one" }, ...keys]} className="w-full" />
        </Field>
        {now.signIn === PASSWORD ? (
          <Field label="Password">
            <Input type="password" autoComplete="off" value={now.password} placeholder={server.hasPassword && !moves ? "Saved" : ""} onChange={(event) => set("password")(event.target.value)} />
          </Field>
        ) : null}
        <Field label="Group">
          <TextCombobox label="Group" value={now.group} onChange={set("group")} suggestions={state.groups.map((g) => g.name)} placeholder="None" className="w-full" />
        </Field>
        <Field label="Start in">
          <Input value={now.startIn} spellCheck={false} autoCapitalize="off" placeholder="Home" onChange={(event) => set("startIn")(event.target.value)} />
        </Field>
        {reach.length > 1 || server.reachFrom ? (
          <Field label="Connect from">
            <ChoiceSelect label="Connect from" value={now.from} onChange={(next) => (set("from")(next), set("via")(NONE))} options={reach.some((r) => r.value === now.from) ? reach : [...reach, { value: now.from, label: "Another computer" }]} className="w-full" />
          </Field>
        ) : null}
        {ways.length > 1 || server.via ? (
          <Field label="Go through">
            <ChoiceCombobox label="Go through" value={now.via} onChange={set("via")} options={ways} className="w-full" />
          </Field>
        ) : null}
      </div>
      {moves && (server.hasPassword || state.hostKeys.some((k) => k.serverId === server.id)) ? (
        <p className="m-0 text-xs text-pretty text-muted-foreground">Saving this forgets {server.hasPassword ? "its password and the key it is known by" : "the key it is known by"}.</p>
      ) : null}
      <div className="flex min-h-7 items-start justify-between gap-3">
        <div className="min-w-0 flex-1 py-1" aria-live="polite">
          {said ? (
            <>
              <StatusMark state={said.state} word={said.state === "working" ? "Connecting" : said.state === "done" ? "Connected" : "Not connected"} className="flex" />
              {said.words ? <p className="m-0 mt-0.5 ps-[22px] text-xs text-pretty text-muted-foreground [overflow-wrap:anywhere]">{said.words}</p> : null}
            </>
          ) : null}
        </div>
        {changed ? (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => (setEdits({}), setSaid(null))}>
            Undo
          </Button>
        ) : null}
        <Button type="submit" size="sm" variant={changed ? "default" : "secondary"} disabled={busy || bad} focusableWhenDisabled={busy}>
          <BusyLabel busy={busy} label={!changed ? "Test" : moves || "signIn" in edits || now.password ? "Save and test" : "Save"} />
        </Button>
      </div>
    </form>
  );
}
