/** A key's dialogs: make or bring one in and put it on servers in one go; one key, and what is done with it. */
import { useRef, useState } from "react";
import type { ServerKey } from "@shared/contract-servers";
import { placesOfKey } from "@shared/servers/rules";
import { confirmAction, DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { CheckRow, Field, FieldRow } from "../../chrome/DialogField";
import { Check, Copy, X } from "../../chrome/icons";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { ChoiceSelect } from "../../components/choice-select";
import { ChoiceToggle } from "../../components/choice-toggle";
import { PageSection } from "../../components/page";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { GroupInput, Input, InputGroup } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { COPIED_MS, copyText } from "../../lib/clipboard";
import { SwapIcon } from "../../motion/IconSwap";
import { INSTALL_WORDS, installOn, Places, REPLACE_WORDS, ServerPicker, settled, withPlace, type Place } from "./installs";
import type { ServersPartProps } from "./parts";
import { codeOf, computerName, countOf, lineOf } from "./said";
import { takeOff } from "./takeOff";

type Shared = Pick<ServersPartProps, "env" | "state" | "call"> & { onClose: () => void };
const QUIET_DELETE = "text-muted-foreground hover:text-destructive";
const HOME = "";

export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const copy = () =>
    void copyText(value).then(
      () => {
        clearTimeout(timer.current);
        setCopied(true);
        timer.current = setTimeout(() => setCopied(false), COPIED_MS);
      },
      () => {},
    );
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <InputGroup
        trailing={
          <Tip label={copied ? "Copied" : "Copy"}>
            <Button variant="ghost" size="icon-xs" aria-label={`Copy ${label.toLowerCase()}`} onClick={copy}>
              <SwapIcon swapped={copied} from={<Copy />} to={<Check />} />
            </Button>
          </Tip>
        }
      >
        <GroupInput readOnly aria-label={label} value={value} className="truncate font-mono text-xs" />
      </InputGroup>
    </div>
  );
}

/** The answers of an install, one row a server, and Retry on each that failed. */
function useInstall(call: ServersPartProps["call"]) {
  const [places, setPlaces] = useState<Place[] | null>(null);
  const said = (place: Place) => setPlaces((all) => withPlace(all ?? [], place));
  return {
    places,
    run(keyId: string, serverIds: readonly string[], use: boolean) {
      setPlaces(serverIds.map((serverId) => ({ serverId, state: "queued" })));
      void installOn(call, keyId, serverIds, use, said);
    },
    retry: (keyId: string, serverId: string, use: boolean) => void installOn(call, keyId, [serverId], use, said),
  };
}

function Installed({ places, state, onRetry, onClose }: { places: Place[]; state: Shared["state"]; onRetry: (serverId: string) => void; onClose: () => void }) {
  return (
    <>
      <ModalBody>
        <Places places={places} words={INSTALL_WORDS} servers={state.servers} onRetry={onRetry} />
      </ModalBody>
      <DialogFooter confirmLabel="Done" disabled={!settled(places)} closeOnConfirm onConfirm={onClose} />
    </>
  );
}
const installTitle = (places: readonly Place[], name: string): string =>
  !settled(places) ? `Installing ${name}` : places.every((p) => p.state === "done") ? `${name} is ready` : `${name} is not on ${countOf(places.filter((p) => p.state === "failed").length, "server")}`;

const USE = "Sign in with it from now on";

/** Make a key, or bring one in, and put it on the servers he ticks. `on`: a server ticked from the start. */
export function NewKey({ env, state, call, onClose, on }: Shared & { on?: string }) {
  const first = state.servers.find((s) => s.id === on);
  const [mode, setMode] = useState<"make" | "import">("make");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"ed25519" | "rsa">("ed25519");
  const [text, setText] = useState("");
  const [phrase, setPhrase] = useState<string | null>(null);
  const [heldAt, setHeldAt] = useState<string>(first?.reachFrom ?? HOME);
  const [picked, setPicked] = useState<string[]>(first ? [first.id] : []);
  const [use, setUse] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string | null; words: string } | null>(null);
  const [made, setMade] = useState<ServerKey | null>(null);
  const install = useInstall(call);
  const file = useRef<HTMLInputElement>(null);
  // a key never leaves the computer that holds it, so only servers reached from there can take it
  const places = [...new Set([HOME, ...state.servers.map((s) => s.reachFrom ?? HOME)])];
  const servers = state.servers.filter((s) => (s.reachFrom ?? HOME) === heldAt);
  const importing = mode === "import";
  const locked = error?.code === "key-locked";

  const go = async () => {
    setBusy(true);
    setError(null);
    const at = heldAt === HOME ? null : heldAt;
    const asked = importing ? call("servers.keys.import", { name: name.trim(), privateKey: text, heldAt: at, ...(phrase ? { passphrase: phrase } : {}) }) : call("servers.keys.make", { name: name.trim(), kind, heldAt: at });
    await asked.then(
      (key) => {
        setText("");
        setPhrase(null);
        setMade(key);
        if (picked.length) install.run(key.id, picked, use);
      },
      (err: unknown) => {
        const code = codeOf(err);
        if (code === "key-locked") setPhrase((typed) => typed ?? "");
        setError({ code, words: lineOf(err) });
      },
    );
    setBusy(false);
  };

  if (made)
    return (
      <Modal title={install.places ? installTitle(install.places, made.name) : `${made.name} is ready`} size="sm" onClose={onClose}>
        {install.places ? (
          <Installed places={install.places} state={state} onRetry={(id) => install.retry(made.id, id, use)} onClose={onClose} />
        ) : (
          <>
            <ModalBody>
              <CopyField label="Public key" value={made.publicKey} />
            </ModalBody>
            <DialogFooter confirmLabel="Done" closeOnConfirm onConfirm={onClose} />
          </>
        )}
      </Modal>
    );
  return (
    <Modal title={importing ? "Import a key" : "New key"} size="sm" busy={busy} onClose={onClose}>
      <ModalBody className="min-h-0">
        <Field label="Name">
          <Input autoFocus value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </Field>
        {importing ? (
          <>
            <Field
              label="Private key"
              error={error && !locked ? error.words : undefined}
              aside={
                <Button size="xs" variant="ghost" className="-my-1 -me-2 text-muted-foreground" onClick={() => file.current?.click()}>
                  Choose file…
                </Button>
              }
            >
              <Textarea rows={4} spellCheck={false} autoComplete="off" value={text} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" onChange={(event) => setText(event.target.value)} className="resize-none font-mono text-xs leading-5" />
            </Field>
            <input
              ref={file}
              type="file"
              hidden
              aria-label="Private key file"
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                event.target.value = "";
                if (!chosen) return;
                if (!name.trim()) setName(chosen.name);
                if (chosen.size > 50_000) return setError({ code: null, words: "That file is too large to be a private key." });
                void chosen.text().then(setText);
              }}
            />
            {phrase === null ? null : (
              <Field label="Passphrase" error={locked ? error?.words : undefined}>
                <Input type="password" autoComplete="off" value={phrase} onChange={(event) => setPhrase(event.target.value)} />
              </Field>
            )}
          </>
        ) : null}
        {importing && places.length < 2 ? null : (
          <div className="flex flex-col">
            {importing ? null : (
              <FieldRow label="Type">
                <ChoiceToggle label="Type" value={kind} onChange={setKind} options={[{ value: "ed25519", label: "Ed25519" }, { value: "rsa", label: "RSA 4096" }]} />
              </FieldRow>
            )}
            {places.length > 1 ? (
              <FieldRow label="Keep it on" description="For the servers reached from there.">
                <ChoiceSelect
                  label="Keep it on"
                  value={heldAt}
                  onChange={(next) => {
                    setHeldAt(next);
                    setPicked([]);
                  }}
                  options={places.map((value) => ({ value, label: computerName(value || null, env) }))}
                  className="w-40"
                />
              </FieldRow>
            ) : null}
          </div>
        )}
        {servers.length ? <ServerPicker label="Install on" servers={servers} groups={state.groups} picked={picked} onPicked={setPicked} /> : null}
        {picked.length ? <CheckRow label={USE} checked={use} onCheckedChange={setUse} /> : null}
        {importing ? null : <ErrorLine error={error?.words ?? null} />}
      </ModalBody>
      <DialogFooter
        start={
          importing ? null : (
            <Button variant="ghost" disabled={busy} onClick={() => (setMode("import"), setError(null))}>
              Import…
            </Button>
          )
        }
        onCancel={onClose}
        pending={busy}
        confirmLabel={`${importing ? "Import" : "Make"}${picked.length ? " and install" : ""}`}
        disabled={!name.trim() || (importing && !text.trim())}
        onConfirm={() => void go()}
      />
    </Modal>
  );
}

/** One key: its name, its public half, where it is, and the ways on: install, replace, delete. */
export function KeyDialog({ keyId, env, state, call, onClose }: Shared & { keyId: string }) {
  const now = state.keys.find((k) => k.id === keyId);
  // replaced or deleted while its dialog is open: the last words of it stay until the dialog goes
  const [held, setHeld] = useState(now);
  if (now && now !== held) setHeld(now);
  const [step, setStep] = useState<"key" | "install" | "replace">("key");
  const [busy, setBusy] = useState(false);
  const install = useInstall(call);
  const [use, setUse] = useState(true);
  // a replacement takes the key's name, so the title keeps the one he pressed
  const [replacing, setReplacing] = useState("");
  const key = now ?? held;
  if (!key) return null;
  const title = step === "replace" ? `Replace ${replacing}` : install.places ? installTitle(install.places, key.name) : step === "install" ? `Install ${key.name}` : key.name;
  return (
    <Modal title={title} size="sm" busy={busy} onClose={onClose}>
      {step === "replace" ? (
        <Replace env={env} keyRow={key} state={state} call={call} setBusy={setBusy} onClose={onClose} />
      ) : install.places ? (
        <Installed places={install.places} state={state} onRetry={(id) => install.retry(key.id, id, use)} onClose={onClose} />
      ) : step === "install" ? (
        <Pick keyRow={key} state={state} use={use} setUse={setUse} onPick={(ids) => install.run(key.id, ids, use)} onClose={onClose} />
      ) : (
        <Facts env={env} keyRow={key} state={state} call={call} busy={busy} setBusy={setBusy} onStep={(to) => (setStep(to), setReplacing(key.name))} onClose={onClose} />
      )}
    </Modal>
  );
}

function Facts({ keyRow: key, state, call, busy, setBusy, onStep, onClose }: Shared & { keyRow: ServerKey; busy: boolean; setBusy: (busy: boolean) => void; onStep: (step: "install" | "replace") => void }) {
  const close = useModalClose();
  const [name, setName] = useState(key.name);
  const [phrase, setPhrase] = useState("");
  const [keep, setKeep] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const at = placesOfKey(key.id, state).flatMap((id) => state.servers.find((s) => s.id === id) ?? []);
  const free = state.servers.some((s) => s.reachFrom === key.heldAt && !at.includes(s));
  const change = async () => {
    if (name.trim() !== key.name) await call("servers.keys.rename", { id: key.id, name: name.trim() });
    if (phrase) await call("servers.secret.set", { of: { at: "key", id: key.id }, secret: phrase, keep });
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    const why = await change().then(() => null, lineOf);
    setBusy(false);
    if (why !== null) setError(why);
    else close?.(onClose);
  };
  const remove = async () => {
    const gone = await confirmAction({
      title: `Delete ${key.name}?`,
      body: at.length ? `It comes off ${countOf(at.length, "server")} and cannot be brought back.` : "It cannot be brought back.",
      action: "Delete",
      danger: true,
      run: () =>
        call("servers.keys.remove", { id: key.id }).then(
          () => {},
          (err: unknown) => Promise.reject(new Error(lineOf(err))),
        ),
    });
    if (gone) close?.(onClose);
  };
  return (
    <>
      <ModalBody>
        <Field label="Name">
          <Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </Field>
        <CopyField label="Public key" value={key.publicKey} />
        {key.locked ? (
          <div className="flex flex-col gap-1">
            <Field label="Passphrase" hint="This key opens only after you type it.">
              <Input type="password" autoComplete="off" value={phrase} onChange={(event) => setPhrase(event.target.value)} />
            </Field>
            {phrase ? <CheckRow label="Remember it" checked={keep} onCheckedChange={setKeep} /> : null}
          </div>
        ) : null}
        <PageSection
          title={at.length ? `On ${countOf(at.length, "server")}` : "On no server"}
          action={
            free ? (
              <Button size="sm" variant="ghost" onClick={() => onStep("install")}>
                Install on…
              </Button>
            ) : null
          }
        >
          <ul className="max-h-52 overflow-x-hidden overflow-y-auto">
            {at.map((s) => (
              <li key={s.id} className="flex h-8 min-w-0 items-center gap-1 text-[13px] leading-5">
                <span className="min-w-0 flex-1 truncate text-foreground">{s.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{s.host}</span>
                <Tip label="Take off…">
                  <Button size="icon-xs" variant="ghost" className="text-muted-foreground hover:text-destructive" disabled={busy} aria-label={`Take it off ${s.name}`} onClick={() => void takeOff(call, key, s)}>
                    <X />
                  </Button>
                </Tip>
              </li>
            ))}
          </ul>
        </PageSection>
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter
        start={
          <Button variant="ghost" className={QUIET_DELETE} disabled={busy} onClick={() => void remove()}>
            Delete…
          </Button>
        }
        onCancel={onClose}
        pending={busy}
        confirmLabel="Save"
        disabled={!name.trim() || (name.trim() === key.name && !phrase)}
        onConfirm={() => void save()}
      >
        {at.length ? (
          <Button variant="secondary" disabled={busy} onClick={() => onStep("replace")}>
            Replace…
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}

function Pick({ keyRow: key, state, use, setUse, onPick, onClose }: { keyRow: ServerKey; state: Shared["state"]; use: boolean; setUse: (use: boolean) => void; onPick: (serverIds: string[]) => void; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const at = placesOfKey(key.id, state);
  return (
    <>
      <ModalBody className="min-h-0">
        <ServerPicker label="Install on" servers={state.servers.filter((s) => s.reachFrom === key.heldAt && !at.includes(s.id))} groups={state.groups} picked={picked} onPicked={setPicked} />
        {picked.length ? <CheckRow label={USE} checked={use} onCheckedChange={setUse} /> : null}
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Install" disabled={!picked.length} onConfirm={() => onPick(picked)} />
    </>
  );
}

/**
 * A new key in the old one's place, server by server. The answer comes once, at the end; each server's row moves
 * before that, as the old key leaves it in the state. One that fails keeps the old key, and Retry gives it the same new one.
 */
function Replace({ keyRow, state, call, setBusy, onClose }: Shared & { keyRow: ServerKey; setBusy: (busy: boolean) => void }) {
  const [old] = useState(keyRow);
  const [at, setAt] = useState<string[] | null>(null);
  const [answer, setAnswer] = useState<Place[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (serverIds: string[], other: string | null) => {
    setAt(serverIds);
    setBusy(true);
    setError(null);
    await call("servers.keys.replace", { id: old.id, ...(other ? { with: other } : {}) }).then(
      ({ key, places }) => {
        const said = places.map((p): Place => ({ serverId: p.serverId, state: p.ok ? "done" : "failed", ...(p.error ? { error: p.error } : {}) }));
        setAnswer((was) => [...was.filter((p) => !said.some((s) => s.serverId === p.serverId)), ...said]);
        setNext(key.id === old.id ? null : key.id);
      },
      (err: unknown) => setError(lineOf(err)),
    );
    setAt(null);
    setBusy(false);
  };
  const first = placesOfKey(old.id, state);
  if (!at && !answer.length)
    return (
      <>
        <ModalBody>
          <p className="text-sm text-pretty text-muted-foreground">
            {countOf(first.length, "server")} get{first.length === 1 ? "s" : ""} a new key. The old one comes off each only after the new one signs in there.
          </p>
          <ErrorLine error={error} />
        </ModalBody>
        <DialogFooter onCancel={onClose} confirmLabel="Replace" onConfirm={() => void run(first, null)} />
      </>
    );
  const working = at ?? [];
  const now = working.find((id) => first.includes(id));
  const live = working.map((id): Place => ({ serverId: id, state: !first.includes(id) ? "done" : id === now ? "working" : "queued" }));
  const places = [...answer.filter((p) => !working.includes(p.serverId)), ...live];
  const failed = places.filter((p) => p.state === "failed");
  return (
    <>
      <ModalBody>
        <Places places={places} words={REPLACE_WORDS} servers={state.servers} />
        {failed.length ? <p className="text-xs text-pretty text-muted-foreground">{failed.length === 1 ? "That server keeps" : `Those ${failed.length} servers keep`} the old key.</p> : null}
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter confirmLabel="Done" disabled={!!at} closeOnConfirm onConfirm={onClose}>
        {failed.length && !at ? (
          <Button variant="secondary" onClick={() => void run(failed.map((p) => p.serverId), next)}>
            Retry
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}
