import { useRef, useState } from "react";
import { ConvexProvider } from "convex/react";
import { MailClientProvider, MailEditor, MailKitProvider, signatureLine, useMailClient, useMailKit, type MailClient, type MailEditorProps } from "work-kit/mail";
import type { HostActions, MailAccount, MailAddressView, MailDomainView, MailNotify, MailSignature, MailView, SignatureDefault, ViewActions } from "work-kit/mail";
import { identitiesOf, isPurdue, type ComposeAccount } from "work-kit/mail/lib/compose";
import { fromMailHtml, toMailHtml } from "work-kit/mail/lib/mail-html";
import { SECTOR_KEYS, type SectorKey } from "work-kit/lifeos/types";
import "work-kit/mail/styles.css";
import "./mail.css";
import { confirmAction } from "../../chrome/ConfirmDialog";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { Field, FieldRow } from "../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { ChoiceSelect } from "../../components/choice-select";
import { SettingSwitch } from "../../components/setting-switch";
import { PageEmpty, PageRow, PageRowsSkeleton, PageSection } from "../../components/page";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { registry, useEnvironments } from "../../lib/connection";
import { useWorkHosts, workHome } from "../../lib/workSwitch";
import { SaveMark } from "../../surfaces/settings/parts/SaveMark";
import { OpenCue, SettingRow, SettingSection } from "../../surfaces/settings/parts/SettingRow";
import { useSaved } from "../../surfaces/settings/parts/useSaved";
import { settingTitle } from "../../lib/settings/map";
import { LifeosLine } from "../connections/LifeosLine";
import { useJobName } from "../jobName";
import { useLifeosSession } from "../shell/lifeos";
import { GrantsRow } from "../shell/WorkPageSends";
import { mailClientFor } from "./client";
import { tempcodeMailKit } from "./kit";
import { AddressDialog, AddressesSection, MailboxDialog, lifeosWords, openDomains } from "./MailHostSettings";
import { ViewsSection } from "./MailViewSettings";

/**
 * Settings → Mail (docs/agents/work-mail.md "Settings", docs/agents/settings.md "The pages: Work"): mail's settings
 * drawn through the page's own parts over work-kit's mail client, so the page reads as every other: Writing, Reading,
 * Notifications, Signatures, Views, Accounts and Addresses, then the one open row to the send grants Work shows too.
 * Views draw for a client that has them, and New mailbox, Addresses and a hosted mailbox's own rows for a client that
 * reaches the mailboxes LifeOS hosts (work-kit's `useMailViews`, `useMailDomains`; MailHostSettings.tsx). LifeOS keeps every value, on the
 * computer's whole LifeOS session (mail belongs to no one job), so LifeOS desktop and the phone read the same. A row
 * moves at once and goes back if LifeOS refuses; a signature and an account open in a dialog; Delete… asks first.
 * work-kit's own settings screen stays LifeOS's.
 */

/** Settings → Mail: the settings of the computer new jobs are made on (its LifeOS session is LifeOS's, the same everywhere). */
export function MailPage() {
  const linked = useEnvironments();
  useWorkHosts();
  const home = workHome(linked, registry.primaryEnvironmentId);
  return (
    <>
      {home ? <Section environmentId={home} /> : null}
      <SettingSection of="mail.grants">
        <GrantsRow id="mail.grants" />
      </SettingSection>
    </>
  );
}

/** One computer's LifeOS session, or its state in the page's first section's place. */
export function Section({ environmentId }: { environmentId: string }) {
  const lifeos = useLifeosSession(environmentId, null);
  if (!lifeos.client)
    return (
      <PageSection data-mail-down="">
        <LifeosLine session={lifeos} onWorkPage waiting={<PageRowsSkeleton rows={3} control="select" />} />
      </PageSection>
    );
  return (
    <ConvexProvider client={lifeos.client}>
      <MailClientProvider client={mailClientFor(environmentId, lifeos.client.url, "all")}>
        <MailSettingsBody />
      </MailClientProvider>
    </ConvexProvider>
  );
}

type Editor = NonNullable<Parameters<NonNullable<MailEditorProps["onReady"]>>[0]>;
type MailEditorTools = NonNullable<Parameters<NonNullable<MailEditorProps["onReady"]>>[1]>;
/** Mail's own settings (work-kit's `MailSettings` type, whose name its index gives the screen). */
type MailSettings = NonNullable<ReturnType<MailClient["useMailSettings"]>>;

const NONE = "none";
/** In an account's dialog: the address still takes its provider's signature. */
const OWN = "own";

const UNDO: { value: string; label: string }[] = [5, 10, 20, 30].map((n) => ({ value: String(n), label: `${n} seconds` }));
const REPLIES = [
  { value: "sender", label: "The sender" },
  { value: "everyone", label: "Everyone" },
];
const PICTURES = [
  { value: "show", label: "Show" },
  { value: "ask", label: "Ask" },
  { value: "never", label: "Never" },
];
const DENSITY = [
  { value: "three", label: "Three lines" },
  { value: "two", label: "Two lines" },
];
const MARK_READ = [
  { value: "second", label: "After a second" },
  { value: "open", label: "On open" },
  { value: "never", label: "Never" },
];
const NOTIFY: { value: MailNotify; label: string }[] = [
  { value: "never", label: "Never" },
  { value: "needsMe", label: "When mail needs me" },
  { value: "all", label: "All new mail" },
];

/**
 * Whether an address still takes the signature its provider keeps for it: it has one there, and nobody has chosen
 * for it here (work-kit's own rule, mail/settings.tsx, which its index does not export).
 */
export function takesOwnSignature(account: Pick<MailAccount, "signatureDefaults">, sends: ComposeAccount | undefined, address: string): boolean {
  const at = address.toLowerCase();
  if (!sends || account.signatureDefaults?.some((d) => d.address.toLowerCase() === at)) return false;
  return identitiesOf(sends).some((i) => i.address.toLowerCase() === at && Boolean(i.signatureHtml));
}

/**
 * What an account's row says under its address: its signatures, by name in quotes so a name never reads as a claim
 * ("“Short” on new mail and replies"), or Closed (work-kit's `accountLine`, worded for the page). Its notices have
 * their own rows, under Notifications.
 */
export function accountWords(account: Pick<MailAccount, "address" | "provider" | "signatureDefaults" | "closedAt">, signatures: readonly MailSignature[], own = false): string {
  if (account.closedAt !== undefined) return "Closed";
  if (account.provider === "outlook-forwarded") return "Outlook adds its own signature";
  const entry = account.signatureDefaults?.find((d) => d.address.toLowerCase() === account.address.toLowerCase());
  const name = (id: string | undefined): string | undefined => {
    const found = signatures.find((s) => s.id === id)?.name;
    return found ? `“${found}”` : undefined;
  };
  const [fresh, reply] = [name(entry?.newMail), name(entry?.reply)];
  return fresh && reply
      ? fresh === reply
        ? `${fresh} on new mail and replies`
        : `${fresh} on new mail, ${reply} on replies`
      : fresh
        ? `${fresh} on new mail`
        : reply
          ? `${reply} on replies`
          : !entry && own
            ? "Its own signature"
            : "No signature";
}

/** The settings under whatever mail client is round them (the mail preview's fixture client draws them in a page). */
export function MailSettingsBody() {
  const client = useMailClient();
  // Each optional part of the client is read in a component of its own, so a render never calls a hook the last one did not.
  return client.useMailViews && client.useViewActions ? <WithViews /> : <WithHost views={null} />;
}

/** The client's views, or null when it has none; the mailboxes LifeOS hosts likewise. Undefined while either loads. */
type ViewsOf = { views: MailView[]; actions: ViewActions } | null;
type HostOf = { domains: MailDomainView[]; addresses: MailAddressView[]; actions: HostActions } | null;

function WithViews() {
  const client = useMailClient();
  const views = client.useMailViews!();
  const actions = client.useViewActions!();
  return <WithHost views={views ? { views, actions } : undefined} />;
}

function WithHost({ views }: { views: ViewsOf | undefined }) {
  const client = useMailClient();
  return client.useMailDomains && client.useMailAddresses && client.useHostActions ? <WithHosted views={views} /> : <MailSettingsPage views={views} hosted={null} />;
}

function WithHosted({ views }: { views: ViewsOf | undefined }) {
  const client = useMailClient();
  const domains = client.useMailDomains!();
  const addresses = client.useMailAddresses!();
  const actions = client.useHostActions!();
  return <MailSettingsPage views={views} hosted={domains && addresses ? { domains, addresses, actions } : undefined} />;
}

function MailSettingsPage({ views, hosted }: { views: ViewsOf | undefined; hosted: HostOf | undefined }) {
  const client = useMailClient();
  const settings = client.useMailSettings();
  const accounts = client.useMailAccounts();
  const compose = client.useComposeAccounts();
  const signatures = client.useSignatures();
  const senders = client.useImageSenders();
  const actions = client.useSettingsActions();
  const [signature, setSignature] = useState<MailSignature | "new" | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [mailbox, setMailbox] = useState(false);
  // A client with views, or with the mailboxes LifeOS hosts, waits for those too: the page draws once, whole.
  if (!settings || !accounts || !signatures || views === undefined || hosted === undefined)
    return (
      <>
        <SettingSection of="mail.from">
          <PageRowsSkeleton rows={3} control="select" />
        </SettingSection>
        <SettingSection of="mail.pictures">
          <PageRowsSkeleton rows={3} control="select" />
        </SettingSection>
        <SettingSection of="mail.notify">
          <PageRowsSkeleton rows={2} control="select" />
        </SettingSection>
        <SettingSection of="mail.signatures">
          <PageRowsSkeleton rows={2} description control="none" />
        </SettingSection>
        <SettingSection of="mail.accounts">
          <PageRowsSkeleton rows={2} description control="none" />
        </SettingSection>
      </>
    );
  const set = (patch: Partial<MailSettings>) => () =>
    actions.update(patch).catch((err: unknown) => {
      throw new Error(lifeosWords(err, "LifeOS did not save that."));
    });
  const opened = accounts.find((a) => a.id === account);
  // A closed mailbox sends nothing and tells of nothing: only open ones are offered for either.
  const open = accounts.filter((a) => a.closedAt === undefined);
  const makes = hosted ? openDomains(hosted.domains) : [];
  return (
    <MailKitProvider kit={tempcodeMailKit}>
      <SettingSection of="mail.from">
        <Choice
          id="mail.from"
          value={settings.defaultAccountId && open.some((a) => a.id === settings.defaultAccountId) ? settings.defaultAccountId : NONE}
          options={[{ value: NONE, label: "The last one used" }, ...open.map((a) => ({ value: a.id, label: a.address }))]}
          save={(next) => set({ defaultAccountId: next === NONE ? undefined : next })}
        />
        <Choice id="mail.replies" value={settings.replyDefault} options={REPLIES} save={(next) => set({ replyDefault: next as MailSettings["replyDefault"] })} />
        <Choice id="mail.undo" value={String(settings.undoSeconds)} options={UNDO} save={(next) => set({ undoSeconds: Number(next) as MailSettings["undoSeconds"] })} />
      </SettingSection>
      <SettingSection of="mail.pictures">
        <Choice id="mail.pictures" value={settings.pictures} options={PICTURES} save={(next) => set({ pictures: next as MailSettings["pictures"] })} />
        {settings.pictures === "ask" && senders?.length ? <SendersRow senders={senders} remove={(address) => actions.disallowImages(address)} /> : null}
        <Choice id="mail.density" value={settings.density} options={DENSITY} save={(next) => set({ density: next as MailSettings["density"] })} />
        <Choice id="mail.markRead" value={settings.markRead} options={MARK_READ} save={(next) => set({ markRead: next as MailSettings["markRead"] })} />
      </SettingSection>
      {open.length ? (
        <SettingSection of="mail.notify">
          {open.map((a) => (
            <NotifyRow key={a.id} account={a} save={(notify) => actions.updateAccount(a.id, { notify })} />
          ))}
          {settings.wakeNotify === undefined ? null : (
            <SettingRow id="mail.wakeNotify">
              <SettingSwitch label={settingTitle("mail.wakeNotify")} on={settings.wakeNotify} onChange={(wakeNotify) => set({ wakeNotify })()} />
            </SettingRow>
          )}
        </SettingSection>
      ) : null}
      <SettingSection
        of="mail.signatures"
        action={
          <Button variant="ghost" size="sm" onClick={() => setSignature("new")}>
            New signature…
          </Button>
        }
      >
        {signatures.length ? (
          signatures.map((s) => (
            <PageRow key={s.id} data-signature={s.id} title={s.name} description={signatureLine(s.html) || "Empty"} onOpen={() => setSignature(s)} openLabel={`Signature ${s.name}`}>
              <OpenCue />
            </PageRow>
          ))
        ) : (
          <PageEmpty>No signatures yet</PageEmpty>
        )}
      </SettingSection>
      {views ? <ViewsSection views={views.views} accounts={accounts} actions={views.actions} /> : null}
      <SettingSection
        of="mail.accounts"
        action={
          makes.length ? (
            <Button variant="ghost" size="sm" onClick={() => setMailbox(true)}>
              New mailbox…
            </Button>
          ) : null
        }
      >
        {accounts.length ? (
          accounts.map((a) => (
            <PageRow
              key={a.id}
              data-account={a.id}
              title={a.address}
              description={accountWords(a, signatures, takesOwnSignature(a, compose?.find((c) => c.id === a.id), a.address))}
              onOpen={() => setAccount(a.id)}
              openLabel={a.address}
            >
              <OpenCue />
            </PageRow>
          ))
        ) : (
          <PageEmpty>No mail account. Connect one in LifeOS.</PageEmpty>
        )}
      </SettingSection>
      {signature ? (
        <SignatureDialog
          signature={signature === "new" ? null : signature}
          onClose={() => setSignature(null)}
          onSave={(next) => actions.saveSignature(next)}
          onDelete={(id) => actions.removeSignature(id)}
        />
      ) : null}
      {hosted ? <AddressesSection domains={hosted.domains} addresses={hosted.addresses} accounts={accounts} host={hosted.actions} /> : null}
      {opened ? (
        <AccountDialog
          account={opened}
          sends={compose?.find((c) => c.id === opened.id)}
          signatures={signatures}
          host={hosted && opened.provider === "lifeos" ? { actions: hosted.actions, domains: hosted.domains } : undefined}
          onClose={() => setAccount(null)}
          onSave={(patch) => actions.updateAccount(opened.id, patch)}
        />
      ) : null}
      {hosted && mailbox ? <MailboxDialog domains={makes} create={hosted.actions.createMailbox} onClose={() => setMailbox(false)} /> : null}
    </MailKitProvider>
  );
}

/** One setting's select: it moves at once, marks its save, and goes back with LifeOS's reason when refused. */
function Choice({ id, value, options, save }: { id: string; value: string; options: { value: string; label: string }[]; save: (next: string) => () => Promise<unknown> }) {
  const saved = useSaved();
  const [shown, setShown] = useState<string | null>(null);
  return (
    <SettingRow id={id} saved={saved}>
      <ChoiceSelect
        size="sm"
        label={settingTitle(id)}
        value={shown ?? value}
        options={options}
        onChange={(next) => {
          setShown(next);
          void saved.run(save(next)).finally(() => setShown(null));
        }}
      />
    </SettingRow>
  );
}

/** One mailbox's notices: a select that moves at once, as every row of the page does. */
function NotifyRow({ account, save }: { account: MailAccount; save: (notify: MailNotify) => Promise<unknown> }) {
  const saved = useSaved();
  const [shown, setShown] = useState<MailNotify | null>(null);
  const name = account.label.trim() || account.address;
  return (
    <PageRow data-notify={account.id} title={name} error={saved.error}>
      <SaveMark state={saved.state} />
      <ChoiceSelect
        size="sm"
        label={`Notify me about ${name}`}
        value={shown ?? account.notify ?? "never"}
        options={NOTIFY}
        onChange={(next) => {
          setShown(next);
          void saved
            .run(() =>
              save(next).catch((err: unknown) => {
                throw new Error(lifeosWords(err, "LifeOS did not save that."));
              }),
            )
            .finally(() => setShown(null));
        }}
      />
    </PageRow>
  );
}

/** The senders whose web pictures always show: a row that opens them, each to remove at one press. */
function SendersRow({ senders, remove }: { senders: string[]; remove: (address: string) => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SettingRow id="mail.senders" description={senders.length === 1 ? "1 sender" : `${senders.length} senders`} onOpen={() => setOpen(true)} openLabel="Pictures always show from" />
      {open ? <SendersDialog senders={senders} remove={remove} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function SendersDialog({ senders, remove, onClose }: { senders: string[]; remove: (address: string) => Promise<unknown>; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal onClose={onClose} title="Pictures always show from" size="sm">
      <ModalBody className="gap-0">
        {senders.map((address) => (
          <div key={address} data-sender={address} className="flex min-h-10 items-center gap-3 border-t border-border first:border-t-0">
            <span className="min-w-0 flex-1 truncate text-[13px]">{address}</span>
            <Button variant="ghost" size="sm" className="-me-2.5" onClick={() => void remove(address).catch((err: unknown) => setError(lifeosWords(err, "LifeOS did not remove that sender.")))}>
              Remove
            </Button>
          </div>
        ))}
        <ErrorLine error={error} />
      </ModalBody>
    </Modal>
  );
}

/** A signature's name and its words, with pictures and links; Delete… asks first. */
function SignatureDialog({
  signature,
  onClose,
  onSave,
  onDelete,
}: {
  signature: MailSignature | null;
  onClose: () => void;
  onSave: (next: { id?: string | undefined; name: string; html: string }) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={onClose} title={signature ? signature.name : "New signature"} size="sm" busy={pending}>
      <SignatureForm signature={signature} onClose={onClose} onSave={onSave} onDelete={onDelete} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function SignatureForm({
  signature,
  onClose,
  onSave,
  onDelete,
  pending,
  setPending,
}: {
  signature: MailSignature | null;
  onClose: () => void;
  onSave: (next: { id?: string | undefined; name: string; html: string }) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
  pending: boolean;
  setPending: (pending: boolean) => void;
}) {
  const close = useModalClose();
  const upload = useMailClient().useOutboxActions().upload;
  const [name, setName] = useState(signature?.name ?? "");
  const [live, setLive] = useState<Editor | null>(null);
  const [uploads, setUploads] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const tools = useRef<MailEditorTools | undefined>(undefined);
  const picture = useRef<HTMLInputElement>(null);
  const [start] = useState(() => fromMailHtml(signature?.html ?? ""));
  const done = (): void => (close ? close(onClose) : onClose());
  const run = async (write: () => Promise<unknown>, fallback: string): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await write();
      done();
    } catch (err) {
      setError(lifeosWords(err, fallback));
    }
    setPending(false);
  };
  const remove = async (): Promise<void> => {
    if (!signature) return;
    const sure = await confirmAction({
      title: `Delete the signature “${signature.name}”?`,
      body: "Mail that would take it goes out with no signature until you choose another.",
      action: "Delete",
      danger: true,
    });
    if (sure) await run(() => onDelete(signature.id), "LifeOS did not delete the signature.");
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (live && name.trim() && uploads === 0) void run(() => onSave({ id: signature?.id, name: name.trim(), html: toMailHtml(live.getJSON()).html }), "LifeOS did not save the signature.");
      }}
    >
      <ModalBody>
        <Field label="Name">
          <Input value={name} autoFocus={!signature} maxLength={80} disabled={pending} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="Signature">
          <div data-mail-kit className="tc-mail max-h-64 min-h-30 overflow-x-hidden overflow-y-auto rounded-lg border border-input px-3 py-2.5">
            <MailEditor
              content={start}
              placeholder="Your name, and what goes under it"
              autoFocus={Boolean(signature)}
              upload={upload}
              onUploads={setUploads}
              onUploadError={(message) => setError(message)}
              onReady={(editor, api) => {
                tools.current = api;
                setLive(editor);
              }}
            />
          </div>
        </Field>
        <div className="-mt-2 flex gap-1">
          <Button type="button" variant="ghost" size="sm" className="-ms-2.5" disabled={!live || pending} onClick={() => tools.current?.link()}>
            Link…
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={!live || pending} onClick={() => picture.current?.click()}>
            Picture…
          </Button>
          <input
            ref={picture}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => {
              tools.current?.insertFiles([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
        </div>
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter
        start={
          signature ? (
            <Button type="button" variant="ghost" className="text-muted-foreground hover:text-destructive" disabled={pending} onClick={() => void remove()}>
              Delete…
            </Button>
          ) : undefined
        }
        onCancel={done}
        confirmLabel="Save"
        pending={pending}
        disabled={!live || !name.trim() || uploads > 0}
      />
    </form>
  );
}

type AccountPatch = { label?: string; defaultSector?: SectorKey | null; signatureDefaults?: SignatureDefault[]; codes?: boolean; botSort?: boolean };
/** A mailbox LifeOS hosts: its acts, and the domains an address can be made on. */
type Hosted = { actions: HostActions; domains: MailDomainView[] };
type Chosen = SignatureDefault & { own?: boolean };

/**
 * An account's name, its job, the signature each of its addresses takes, and whether bots may sort it. A mailbox
 * LifeOS hosts (`host`) also shows what only LifeOS changes: its addresses, the name each sends under, the one new mail
 * leaves from, and its closing. All waits for Save but a new address and the closing, which ask in their own dialogs;
 * an address removed goes after Save, with Undo.
 */
function AccountDialog({
  account,
  sends,
  signatures,
  host,
  onClose,
  onSave,
}: {
  account: MailAccount;
  sends: ComposeAccount | undefined;
  signatures: MailSignature[];
  host: Hosted | undefined;
  onClose: () => void;
  onSave: (patch: AccountPatch) => Promise<unknown>;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={onClose} title={account.address} size="sm" busy={pending}>
      <AccountForm account={account} sends={sends} signatures={signatures} host={host} onClose={onClose} onSave={onSave} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function AccountForm({
  account,
  sends,
  signatures,
  host,
  onClose,
  onSave,
  pending,
  setPending,
}: {
  account: MailAccount;
  sends: ComposeAccount | undefined;
  signatures: MailSignature[];
  host: Hosted | undefined;
  onClose: () => void;
  onSave: (patch: AccountPatch) => Promise<unknown>;
  pending: boolean;
  setPending: (pending: boolean) => void;
}) {
  const close = useModalClose();
  const jobName = useJobName();
  const { toast } = useMailKit();
  const own = account.address.toLowerCase();
  const identities = sends ? identitiesOf(sends) : [];
  const closed = account.closedAt !== undefined;
  const outlook = sends ? isPurdue(sends) : account.provider === "outlook-forwarded";
  const [label, setLabel] = useState(account.label);
  const [job, setJob] = useState<string>(account.defaultSector ?? NONE);
  const [codes, setCodes] = useState(account.codes ?? false);
  const [botSort, setBotSort] = useState(account.botSort ?? true);
  // What he changed and has not saved: a signature, a sender name, the default address, an alias to drop.
  const [picked, setPicked] = useState<Record<string, Chosen>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [main, setMain] = useState<string>();
  const [removed, setRemoved] = useState<readonly string[]>([]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The addresses are read live, so one added from here shows at once.
  const addresses = (sends ? identities.map((i) => i.address.toLowerCase()) : [own]).filter((a) => !removed.includes(a));
  const several = addresses.length > 1;
  // `own`: nobody has chosen for the address, and it still takes its provider's signature.
  const rows: Chosen[] = addresses.map(
    (address) => picked[address] ?? { address, ...account.signatureDefaults?.find((d) => d.address.toLowerCase() === address), ...(takesOwnSignature(account, sends, address) && { own: true }) },
  );
  const nameWas = (address: string): string => identities.find((i) => i.address.toLowerCase() === address)?.name ?? "";
  const mainWas = identities.find((i) => i.isDefault)?.address.toLowerCase() ?? own;
  const chose = main !== undefined && addresses.includes(main);
  const from = chose ? main : addresses.includes(mainWas) ? mainWas : own;
  const options = [{ value: NONE, label: "None" }, ...signatures.map((s) => ({ value: s.id, label: s.name }))];
  const ownOptions = [{ value: OWN, label: "Its own signature" }, ...options];
  // A choice for either kind of mail is a choice for the address: the provider's signature is then off for both.
  const pick = (row: Chosen, side: "newMail" | "reply", id: string) => {
    if (id === OWN) return;
    const { own: _own, ...chosen } = row;
    setPicked((all) => ({ ...all, [row.address]: { ...chosen, [side]: id === NONE ? undefined : id } }));
  };
  const addable = host && !closed ? openDomains(host.domains) : [];
  // The mailbox that takes a domain's unknown mail stays open: LifeOS refuses to close it.
  const closable = host && !host.domains.some((d) => d.defaultAccountId === account.id);
  const done = (): void => (close ? close(onClose) : onClose());

  /** The writes only a hosted mailbox has, after the account's: sender names and the default, then the addresses dropped. */
  const settle = async (actions: HostActions): Promise<void> => {
    const accountId = account.id;
    for (const address of addresses) {
      const typed = names[address]?.trim();
      const named = typed !== undefined && typed !== nameWas(address);
      const chosen = address === from && address !== mainWas;
      if (named || chosen) await actions.setSender({ accountId, address, ...(named && { senderName: typed }), ...(chosen && { isDefault: true }) });
    }
    // Undo makes a removed default the default again only when its removal moved the default, not when he chose another.
    const gone = removed.map((address) => ({ address, name: nameWas(address), main: address === mainWas && !chose }));
    for (const { address } of gone) await actions.removeAlias(address);
    const [first] = gone;
    if (!first) return;
    toast({
      message: gone.length === 1 ? `Removed ${first.address}` : `Removed ${gone.length} addresses`,
      action: {
        label: "Undo",
        run: () =>
          void (async () => {
            for (const { address, name, main } of gone) {
              await actions.addAlias({ accountId, address });
              if (name || main) await actions.setSender({ accountId, address, ...(name && { senderName: name }), ...(main && { isDefault: true }) });
            }
          })().catch((err: unknown) => toast({ message: lifeosWords(err, "LifeOS did not put the addresses back."), state: "error" })),
      },
    });
  };
  const save = async (): Promise<void> => {
    const sector = job === NONE ? null : (job as SectorKey);
    const patch: AccountPatch = {
      ...(label.trim() && label.trim() !== account.label && { label: label.trim() }),
      ...(sector !== (account.defaultSector ?? null) && { defaultSector: sector }),
      ...(account.codes !== undefined && codes !== account.codes && { codes }),
      ...(botSort !== (account.botSort ?? true) && { botSort }),
      // Untouched, the signatures stay as they were: an address nobody chose for keeps its provider's.
      ...(!outlook && Object.keys(picked).length > 0 && { signatureDefaults: rows.filter((d) => !d.own).map(({ own: _own, ...d }) => d) }),
    };
    setPending(true);
    setError(null);
    try {
      if (Object.keys(patch).length) await onSave(patch);
      if (host) await settle(host.actions);
      done();
    } catch (err) {
      setError(lifeosWords(err, "LifeOS did not save the account."));
    }
    setPending(false);
  };
  const shut = async (actions: HostActions): Promise<void> => {
    const sure = await confirmAction({
      title: `Close ${account.address}?`,
      body: `${several ? "Mail to its addresses is refused." : "Mail to it is refused."} Nothing is deleted.`,
      action: "Close mailbox",
      run: async () => {
        await actions.closeMailbox(account.id).catch((err: unknown) => {
          throw new Error(lifeosWords(err, "LifeOS did not close the mailbox."));
        });
      },
    });
    if (sure) done();
  };
  const reopen = async (actions: HostActions): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await actions.reopenMailbox(account.id);
    } catch (err) {
      setError(lifeosWords(err, "LifeOS did not reopen the mailbox."));
    }
    setPending(false);
  };
  // The new address's dialog stands beside the form, not in it: a submit in a portal still bubbles through React's tree.
  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending) void save();
        }}
      >
        <ModalBody className="gap-0">
          <FieldRow label="Name">
            <Input aria-label="Name" value={label} disabled={pending} className="w-48" onChange={(event) => setLabel(event.target.value)} />
          </FieldRow>
          <FieldRow label="Job">
            <ChoiceSelect size="sm" className="w-48" label="Job" value={job} disabled={pending} options={[{ value: NONE, label: "None" }, ...SECTOR_KEYS.map((key) => ({ value: key, label: jobName(key) }))]} onChange={setJob} />
          </FieldRow>
          {host && several ? (
            <FieldRow label="Default address">
              <ChoiceSelect size="sm" className="w-48" label="Default address" value={from} disabled={pending} options={addresses.map((a) => ({ value: a, label: a }))} onChange={setMain} />
            </FieldRow>
          ) : null}
          {outlook ? (
            <p className="py-3 text-xs text-muted-foreground">Outlook adds its own signature.</p>
          ) : (
            rows.map((d) => (
              <div key={d.address} data-sender={d.address} className="flex flex-col">
                {/* The title names the account's own address; only an alias is written out. */}
                {several ? (
                  <div className="flex min-h-8 items-center gap-3 pt-3">
                    <span className="me-auto min-w-0 truncate text-xs font-medium text-muted-foreground">{d.address === own ? "Primary address" : d.address}</span>
                    {host && !closed && d.address !== own ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="-me-2 text-muted-foreground hover:text-destructive"
                        aria-label={`Remove ${d.address}`}
                        disabled={pending}
                        onClick={() => setRemoved((list) => [...list, d.address])}
                      >
                        Remove
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                {host ? (
                  <FieldRow label="Sender name">
                    <Input
                      value={names[d.address] ?? nameWas(d.address)}
                      maxLength={80}
                      disabled={pending}
                      className="w-48"
                      onChange={(event) => setNames((all) => ({ ...all, [d.address]: event.target.value }))}
                    />
                  </FieldRow>
                ) : null}
                <FieldRow label="Signature on new mail">
                  <ChoiceSelect size="sm" className="w-48" label={`Signature on new mail from ${d.address}`} value={d.own ? OWN : (d.newMail ?? NONE)} disabled={pending} options={d.own ? ownOptions : options} onChange={(id) => pick(d, "newMail", id)} />
                </FieldRow>
                <FieldRow label="Signature on replies">
                  <ChoiceSelect size="sm" className="w-48" label={`Signature on replies from ${d.address}`} value={d.own ? OWN : (d.reply ?? NONE)} disabled={pending} options={d.own ? ownOptions : options} onChange={(id) => pick(d, "reply", id)} />
                </FieldRow>
              </div>
            ))
          )}
          {addable.length ? (
            <div className="flex min-h-11 items-center">
              <Button type="button" variant="ghost" size="sm" className="-ms-2.5" disabled={pending} onClick={() => setAdding(true)}>
                Add address…
              </Button>
            </div>
          ) : null}
          {/* Only where LifeOS reads the mailbox for codes: a one-time code is set aside with its own notice. */}
          {account.codes !== undefined ? (
            <FieldRow label="One-time codes">
              <Switch aria-label="One-time codes" checked={codes} disabled={pending} onCheckedChange={setCodes} />
            </FieldRow>
          ) : null}
          <FieldRow label="Bots may sort this mailbox">
            <Switch aria-label="Bots may sort this mailbox" checked={botSort} disabled={pending} onCheckedChange={setBotSort} />
          </FieldRow>
          <ErrorLine error={error} />
        </ModalBody>
        <DialogFooter
          start={
            host && closed ? (
              <Button type="button" variant="ghost" className="text-muted-foreground" disabled={pending} onClick={() => void reopen(host.actions)}>
                Reopen mailbox
              </Button>
            ) : host && closable ? (
              <Button type="button" variant="ghost" className="text-muted-foreground hover:text-destructive" disabled={pending} onClick={() => void shut(host.actions)}>
                Close mailbox…
              </Button>
            ) : undefined
          }
          onCancel={done}
          confirmLabel="Save"
          pending={pending}
        />
      </form>
      {host && adding ? (
        <AddressDialog
          title="New address"
          action="Add"
          failed="LifeOS did not add the address."
          domains={addable}
          domain={own.split("@")[1]}
          run={(address) => host.actions.addAlias({ accountId: account.id, address })}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </>
  );
}
