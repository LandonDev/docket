import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { SIGNIN_CLIENT_ID, SIGNIN_SECRET, SIGNIN_WAYS, SIGNIN_WORDS, type GuestSigninSettings, type SigninWay } from "@shared/work/guestSignin";
import { confirmAction, DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { Field } from "../../chrome/DialogField";
import { Check, Copy } from "../../chrome/icons";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { copyText } from "../../lib/clipboard";
import { registry } from "../../lib/connection";
import { hostFailure } from "../../lib/hostFailure";
import { SwapIcon } from "../../motion/IconSwap";
import { SettingRow } from "../../surfaces/settings/parts/SettingRow";

/**
 * Settings → Files, Guest sign-in (docs/agents/work-guests.md "Sign-in"): Google's and Microsoft's sign-in at the
 * gate of a guest link, in place of a mailed code. One row that says which are on, opening a dialog: the redirect
 * address to give each provider's registration, and for each a client ID and a client secret. The secret is typed
 * here and never read back: a kept one shows as "Saved". An emptied client ID turns its way off, asked first: its
 * secret is deleted, and guests who had only that way are shut out until he sets it again.
 *
 * The clients live on the computer that serves guest pages on their own address (`work.guests.signin.get` answers a
 * `redirect` there alone, and only to a window that may manage it). Where no computer does, there is nothing to
 * set, and no row.
 */
export function GuestSigninRow({ hosts, open: startOpen = false }: { hosts: readonly string[]; /** The dialog open from the first paint: the preview's seam. */ open?: boolean }) {
  const { home, load } = useGuestSignin(hosts);
  // The dialog is one computer's: it opens on the computer and the redirect address the row showed at that press, and
  // what he types there is never sent to another. `wanted`: the preview's open, taken once a computer is known.
  const [open, setOpen] = useState<{ env: string; redirect: string | null } | null>(null);
  const [wanted, setWanted] = useState(startOpen);
  if (wanted && home) {
    setWanted(false);
    setOpen({ env: home.env, redirect: home.settings.redirect });
  }
  // A later read names another computer, or another address for this one: the dialog closes with what was typed.
  const stands = !!open && !!home && home.env === open.env && home.settings.redirect === open.redirect;
  if (open && !stands) setOpen(null);
  if (!home) return null;
  return (
    <>
      <SettingRow id="files.signin" description={signinWords(home.settings)} onOpen={() => setOpen({ env: home.env, redirect: home.settings.redirect })} openLabel="Guest sign-in" />
      {open && stands ? <GuestSigninDialog env={open.env} settings={home.settings} onSaved={load} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/** "Off", "Google", "Google and Microsoft": the ways that are on. */
export function signinWords(settings: GuestSigninSettings): string {
  const on = SIGNIN_WAYS.filter((way) => settings[way].clientId && settings[way].secretSet).map((way) => SIGNIN_WORDS[way]);
  return on.length ? on.join(" and ") : "Off";
}

/** A computer's link, or none where it is not linked from this window. */
const linkTo = (env: string): ReturnType<typeof registry.linkOf> | undefined => registry.linkOf(env) ?? undefined;

/** The computer that can offer guests a sign-in, and what it holds: the first of the Work computers that names a redirect address. */
function useGuestSignin(computers: readonly string[]) {
  const [home, setHome] = useState<{ env: string; settings: GuestSigninSettings } | null>(null);
  const key = computers.join(",");
  // Reads in flight, by number: an older one that answers last is dropped.
  const reads = useRef(0);
  const load = useCallback((): void => {
    const n = ++reads.current;
    const envs = key.split(",").filter(Boolean);
    // A computer that refuses (a key that may not manage it) or does not answer has nothing to set from here.
    void Promise.all(envs.map((env) => Promise.resolve(linkTo(env)?.request<GuestSigninSettings>("work.guests.signin.get", {})).then((settings) => (settings ? { env, settings } : null), () => null))).then((all) => {
      if (n !== reads.current) return;
      setHome(all.find((got) => got?.settings.redirect) ?? null);
    });
  }, [key]);
  useEffect(() => load(), [load]);
  // Set from another window: the host says so with its guest links' push.
  useEffect(() => {
    const offs = key
      .split(",")
      .filter(Boolean)
      .map((env) => linkTo(env)?.onPush((push) => push.push === "work.guests" && load()));
    return () => offs.forEach((off) => off?.());
  }, [key, load]);
  return { home, load };
}

type Typed = Record<SigninWay, { clientId: string; secret: string }>;
type Errors = Partial<Record<`${SigninWay}.${"clientId" | "secret"}`, string>>;

export function GuestSigninDialog({ env, settings, onSaved, onClose }: { env: string; settings: GuestSigninSettings; onSaved(): void; onClose(): void }) {
  // A save in flight holds the dialog: Escape, the backdrop and the close button wait for it.
  const [pending, setPending] = useState(false);
  return (
    <Modal data-signin-dialog="" onClose={onClose} busy={pending} title="Guest sign-in" description="In place of a mailed code" size="sm">
      <SigninForm env={env} settings={settings} pending={pending} onPending={setPending} onSaved={onSaved} onClose={onClose} />
    </Modal>
  );
}

/** What is wrong with what he typed for one way, by field; nothing when it can be sent. */
function refusals(way: SigninWay, typed: Typed[SigninWay], kept: GuestSigninSettings[SigninWay]): Errors {
  const clientId = typed.clientId.trim();
  const secret = typed.secret.trim();
  // An emptied ID turns the way off: nothing else is asked of it.
  if (!clientId) return secret ? { [`${way}.clientId`]: SIGNIN_WORDS.badId } : {};
  if (!SIGNIN_CLIENT_ID.test(clientId)) return { [`${way}.clientId`]: SIGNIN_WORDS.badId };
  // A new ID is another client: the secret kept is the old one's, so its own is asked for.
  if (secret ? !SIGNIN_SECRET.test(secret) : !kept.secretSet || clientId !== kept.clientId) return { [`${way}.secret`]: secret ? SIGNIN_WORDS.badSecret : SIGNIN_WORDS.noSecret };
  return {};
}

/**
 * The changed ways sent to their computer, one at a time. Each that stood is told at once (`onSaved`), so its typed
 * secret leaves the dialog then and a retry sends only what did not stand. A refusal ends the run: it answers the
 * refusal's words, or null when every one stood. (Out of the component: the React Compiler takes no branch inside a
 * try.)
 */
async function sendWays(env: string, ways: readonly SigninWay[], typed: Typed, onSaved: (way: SigninWay, kept: GuestSigninSettings[SigninWay]) => void): Promise<string | null> {
  for (const way of ways) {
    const clientId = typed[way].clientId.trim();
    const secret = typed[way].secret.trim();
    const params = secret ? { way, clientId, secret } : { way, clientId };
    try {
      const got = await registry.linkOf(env).request<GuestSigninSettings | undefined>("work.guests.signin.set", params);
      // As the computer says it stands; a computer that says nothing, as what was sent.
      onSaved(way, got?.[way] ?? { clientId, secretSet: clientId !== "" });
    } catch (err) {
      return hostFailure(env, err, `did not save ${SIGNIN_WORDS[way]}'s client`, true);
    }
  }
  return null;
}

/** Asked before a way is turned off: its secret is deleted with it, and it must be pasted again to turn the way back on. */
function confirmOff(ways: readonly SigninWay[]): Promise<boolean> {
  const names = ways.map((way) => SIGNIN_WORDS[way]).join(" and ");
  return confirmAction({ title: `Turn off ${names} sign-in?`, body: `Guests can no longer sign in with ${names}. ${ways.length === 1 ? "Its client secret is" : "Their client secrets are"} deleted.`, action: "Turn off", danger: true });
}

function SigninForm({ env, settings, pending, onPending, onSaved, onClose }: { env: string; settings: GuestSigninSettings; pending: boolean; onPending(pending: boolean): void; onSaved(): void; onClose(): void }) {
  const close = useModalClose();
  // The secrets live in this state alone: closing the dialog unmounts them, and nothing logs them.
  const [typed, setTyped] = useState<Typed>(() => ({ google: { clientId: settings.google.clientId, secret: "" }, microsoft: { clientId: settings.microsoft.clientId, secret: "" } }));
  // What the computer keeps of each way, as this dialog last heard: a way that saved is kept from then, so a retry
  // after another's refusal sends only the one refused.
  const [kept, setKept] = useState<Pick<GuestSigninSettings, SigninWay>>(() => ({ google: settings.google, microsoft: settings.microsoft }));
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const changed = SIGNIN_WAYS.filter((way) => typed[way].clientId.trim() !== kept[way].clientId || typed[way].secret.trim() !== "");
  const done = (): void => (close ? close(onClose) : onClose());
  // A way that stood: its secret leaves this dialog at once, and its field says Saved.
  const stood = (way: SigninWay, now: GuestSigninSettings[SigninWay]): void => {
    setKept((was) => ({ ...was, [way]: now }));
    setTyped((was) => ({ ...was, [way]: { clientId: now.clientId, secret: "" } }));
  };

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (pending || changed.length === 0) return;
    const found = Object.assign({}, ...changed.map((way) => refusals(way, typed[way], kept[way]))) as Errors;
    setErrors(found);
    if (Object.keys(found).length) return;
    const off = changed.filter((way) => !typed[way].clientId.trim() && kept[way].secretSet);
    if (off.length && !(await confirmOff(off))) return;
    onPending(true);
    setError(null);
    const failed = await sendWays(env, changed, typed, stood);
    if (failed) {
      setError(failed);
      onPending(false);
      return onSaved();
    }
    onPending(false);
    onSaved();
    done();
  };

  const set = (way: SigninWay, field: "clientId" | "secret", value: string): void => {
    setTyped((was) => ({ ...was, [way]: { ...was[way], [field]: value } }));
    const key = `${way}.${field}` as const;
    if (errors[key])
      setErrors((was) => {
        const rest = { ...was };
        delete rest[key];
        return rest;
      });
    if (error) setError(null);
  };

  return (
    <form onSubmit={(event) => void save(event)}>
      <ModalBody>
        {settings.redirect ? <RedirectAddress url={settings.redirect} /> : null}
        {SIGNIN_WAYS.map((way) => (
          <WayFields key={way} way={way} typed={typed[way]} saved={kept[way].secretSet} errors={errors} readOnly={pending} onChange={(field, value) => set(way, field, value)} />
        ))}
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Save" pending={pending} disabled={changed.length === 0} />
    </form>
  );
}

/** One provider's two fields under its name: groups 16px apart, a group's own fields 8px. */
function WayFields({ way, typed, saved, errors, readOnly, onChange }: { way: SigninWay; typed: Typed[SigninWay]; saved: boolean; errors: Errors; readOnly: boolean; onChange(field: "clientId" | "secret", value: string): void }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} data-signin-way={way} className="flex min-w-0 flex-col gap-2">
      <h3 id={id} className="text-[13px] font-medium text-foreground">
        {SIGNIN_WORDS[way]}
      </h3>
      <Field label="Client ID" error={errors[`${way}.clientId`]}>
        <Input value={typed.clientId} maxLength={200} autoComplete="off" spellCheck={false} readOnly={readOnly} onChange={(e) => onChange("clientId", e.target.value)} />
      </Field>
      <Field label="Client secret" error={errors[`${way}.secret`]}>
        <Input type="password" value={typed.secret} maxLength={500} autoComplete="off" spellCheck={false} placeholder={saved ? "Saved" : undefined} readOnly={readOnly} onChange={(e) => onChange("secret", e.target.value)} />
      </Field>
    </div>
  );
}

/** The one address both registrations take, to copy: the made link's address box (Share.tsx `MadeAddress`), under a field's label. */
function RedirectAddress({ url }: { url: string }) {
  const id = useId();
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = (): void =>
    void copyText(url).then(
      () => {
        setFailed(false);
        setCopied(true);
      },
      () => setFailed(true),
    );
  return (
    <div data-signin-redirect="" className="flex min-w-0 flex-col gap-1">
      <span id={id} className="text-xs font-medium text-muted-foreground">
        Redirect address
      </span>
      <div className="flex h-9 min-w-0 items-center gap-2 rounded-lg border border-input ps-3 pe-1">
        <span aria-labelledby={id} className="min-w-0 flex-1 truncate font-mono text-xs select-all">
          {url}
        </span>
        <Button type="button" variant="ghost" size="xs" onClick={copy}>
          <SwapIcon swapped={copied} from={<Copy />} to={<Check />} />
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {failed ? <ErrorLine error="It didn't copy. Select the address to copy it." /> : null}
    </div>
  );
}
