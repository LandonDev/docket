import { useId, useState, type ReactNode } from "react";
import { MAILBOX_NAME_MAX, useMailKit, type HostActions, type MailAccount, type MailAddressView, type MailDomainView } from "work-kit/mail";
import { SECTOR_KEYS, type SectorKey } from "work-kit/lifeos/types";
import { DialogFooter } from "../../chrome/ConfirmDialog";
import { CheckRow, Field } from "../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { ChoiceSelect } from "../../components/choice-select";
import { PageEmpty, PageRow } from "../../components/page";
import { Button } from "../../components/ui/button";
import { GroupInput, Input, InputGroup } from "../../components/ui/input";
import { workErrorWords } from "../../lib/workErrorWords";
import { SaveMark } from "../../surfaces/settings/parts/SaveMark";
import { SettingSection } from "../../surfaces/settings/parts/SettingRow";
import { useSaved } from "../../surfaces/settings/parts/useSaved";
import { useJobName } from "../jobName";

/**
 * Settings → Mail's parts for the mailboxes LifeOS hosts itself (docs/agents/work-mail.md "Settings"): the Addresses
 * section, and the dialogs that make a thing on a domain LifeOS holds (a mailbox, an alias, a forward, a closed
 * address). Each dialog sends on its verb and stays open while LifeOS answers; a refusal shows under the address in
 * LifeOS's words and keeps what he typed. work-kit's own `settings/` parts are LifeOS's; these are drawn in the page's.
 */

/** A LifeOS refusal in the house's words. */
export const lifeosWords = (err: unknown, fallback: string): string => workErrorWords(err, { write: true }) || fallback;

/** The domains an address can be made on: one whose addresses are fixed (`rules`) takes none. */
export const openDomains = (domains: readonly MailDomainView[] | undefined): MailDomainView[] => domains?.filter((d) => d.routing === "catchAll") ?? [];

/** A mailbox's name when he gives none: its address's first part, capitalised. */
export const nameOf = (local: string): string => local.charAt(0).toUpperCase() + local.slice(1);

/** What an address's row says under it. A numbered row speaks for the numbered addresses too. */
export function addressLine(row: Pick<MailAddressView, "kind" | "local" | "match" | "forwardTo">): string {
  const numbered = row.match === "numbered" ? `, with ${row.local}1, ${row.local}2 and so on` : "";
  return row.kind === "forward" ? `Forwards to ${row.forwardTo ?? ""}${numbered}` : `Closed${numbered}`;
}

/**
 * The Addresses section's rows: forwards, then closed addresses, each by address. A mailbox's own address and its
 * aliases stand in the mailbox's dialog; an address its mailbox closed with itself comes back when the mailbox reopens.
 */
export function listedAddresses(addresses: readonly MailAddressView[], accounts: readonly Pick<MailAccount, "id" | "closedAt">[]): MailAddressView[] {
  const withMailbox = (row: MailAddressView) => row.closedAt !== undefined && accounts.some((a) => a.id === row.accountId && a.closedAt === row.closedAt);
  return (["forward", "closed"] as const).flatMap((kind) => addresses.filter((row) => row.kind === kind && !withMailbox(row)).sort((a, b) => a.address.localeCompare(b.address)));
}

/** Every address on his domains that is not a mailbox's, and where the rest of each domain's mail goes. */
export function AddressesSection({ domains, addresses, accounts, host }: { domains: MailDomainView[]; addresses: MailAddressView[]; accounts: MailAccount[]; host: HostActions }) {
  const [dialog, setDialog] = useState<"forward" | "close" | null>(null);
  if (!domains.length) return null;
  const addable = openDomains(domains);
  const forwardable = addable.filter((d) => d.verifiedForwards.length);
  const rows = listedAddresses(addresses, accounts);
  const rest = domains.flatMap((d) => {
    const to = accounts.find((a) => a.id === d.defaultAccountId);
    return to ? [{ domain: d.domain, to: to.address }] : [];
  });
  return (
    <SettingSection
      of="mail.addresses"
      action={
        addable.length ? (
          <span className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => setDialog("close")}>
              Close an address…
            </Button>
            {forwardable.length ? (
              <Button variant="ghost" size="sm" onClick={() => setDialog("forward")}>
                New forward…
              </Button>
            ) : null}
          </span>
        ) : null
      }
    >
      {rows.map((row) => (
        <AddressRow key={row.id} row={row} host={host} />
      ))}
      {rest.map(({ domain, to }) => (
        <PageRow key={domain} data-rest={domain} title={domains.length > 1 ? `Everything else on ${domain}` : "Everything else"} description={`Goes to ${to}`} />
      ))}
      {rows.length || rest.length ? null : <PageEmpty>No forwards or closed addresses</PageEmpty>}
      {dialog === "forward" ? <ForwardDialog domains={forwardable} add={host.addForward} onClose={() => setDialog(null)} /> : null}
      {dialog === "close" ? <AddressDialog title="Close an address" action="Close address" failed="LifeOS did not close the address." domains={addable} run={host.closeAddress} onClose={() => setDialog(null)} /> : null}
    </SettingSection>
  );
}

/** A forward closes at one press, with Undo that puts it back; a closed address reopens at one press. */
function AddressRow({ row, host }: { row: MailAddressView; host: HostActions }) {
  const saved = useSaved();
  const { toast } = useMailKit();
  const fail = (fallback: string) => (err: unknown) => {
    throw new Error(lifeosWords(err, fallback));
  };
  const close = async () => {
    await host.closeAddress(row.address).catch(fail("LifeOS did not close the address."));
    const { forwardTo } = row;
    toast({
      message: `Closed ${row.address}`,
      ...(forwardTo && {
        action: {
          label: "Undo",
          run: () =>
            void (async () => {
              await host.reopenAddress(row.address);
              await host.addForward({ address: row.address, to: forwardTo, numbered: row.match === "numbered" });
            })().catch((err: unknown) => toast({ message: lifeosWords(err, "LifeOS did not put the forward back."), state: "error" })),
        },
      }),
    });
  };
  const forward = row.kind === "forward";
  return (
    <PageRow data-address={row.address} title={row.address} description={addressLine(row)} error={saved.error}>
      <SaveMark state={saved.state} />
      <Button
        variant="ghost"
        size="sm"
        className="-me-2.5"
        aria-label={`${forward ? "Close" : "Reopen"} ${row.address}`}
        onClick={() => void saved.run(forward ? close : () => host.reopenAddress(row.address).catch(fail("LifeOS did not reopen the address.")))}
      >
        {forward ? "Close" : "Reopen"}
      </Button>
    </PageRow>
  );
}

/** An address in the making: what he typed before the @, and the domain after it. */
function useAddress(domains: readonly Pick<MailDomainView, "domain">[], start?: string) {
  const [local, setLocal] = useState("");
  const [picked, setPicked] = useState(start);
  const domain = domains.some((d) => d.domain === picked) ? picked : domains[0]?.domain;
  return { local, setLocal, domain, setDomain: setPicked, address: local && domain ? `${local}@${domain}` : undefined };
}

/**
 * The part before the @, with the domain after it: written in the field where he has one domain, a select beside it
 * where he has more. `error` is LifeOS's refusal, under the field in the field's own red.
 */
function AddressField({ at, domains, error, disabled, onChange }: { at: ReturnType<typeof useAddress>; domains: readonly Pick<MailDomainView, "domain">[]; error: string | null; disabled: boolean; onChange: () => void }) {
  const id = useId();
  const several = domains.length > 1;
  return (
    <div data-slot="dialog-field" className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        Address
      </label>
      <div className="flex min-w-0 items-center gap-2">
        <InputGroup className="flex-1">
          <GroupInput
            id={id}
            value={at.local}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            onChange={(event) => {
              // A whole address pasted in keeps its first part; the domain is the one shown.
              at.setLocal(event.target.value.trim().toLowerCase().split("@")[0] ?? "");
              onChange();
            }}
          />
          <span className="shrink-0 text-[13px] text-muted-foreground">{several ? "@" : `@${at.domain ?? ""}`}</span>
        </InputGroup>
        {several && at.domain ? (
          <ChoiceSelect
            label="Domain"
            value={at.domain}
            disabled={disabled}
            options={domains.map((d) => ({ value: d.domain, label: d.domain }))}
            onChange={(next) => {
              at.setDomain(next);
              onChange();
            }}
          />
        ) : null}
      </div>
      {error ? (
        <p id={`${id}-error`} className="-mt-0.5 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** A dialog's one write: it closes when LifeOS has it, and otherwise says why in LifeOS's words and stays. */
function useWrite(onClose: () => void, setPending: (on: boolean) => void, fallback: string) {
  const close = useModalClose();
  const [error, setError] = useState<string | null>(null);
  return {
    error,
    clear: () => setError(null),
    send(write: () => Promise<unknown>) {
      setPending(true);
      setError(null);
      write().then(
        () => {
          setPending(false);
          if (close) close(onClose);
          else onClose();
        },
        (err: unknown) => {
          setError(lifeosWords(err, fallback));
          setPending(false);
        },
      );
    },
  };
}

/** A small dialog whose form holds one write: the modal waits while it is in flight. */
function WriteDialog({ title, onClose, children }: { title: string; onClose: () => void; children: (pending: boolean, setPending: (on: boolean) => void) => ReactNode }) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={onClose} title={title} size="sm" busy={pending}>
      {children(pending, setPending)}
    </Modal>
  );
}

/** A new mailbox: its address, its name (which follows the address until he writes one) and its job. */
export function MailboxDialog({ domains, create, onClose }: { domains: readonly Pick<MailDomainView, "domain">[]; create: HostActions["createMailbox"]; onClose: () => void }) {
  return (
    <WriteDialog title="New mailbox" onClose={onClose}>
      {(pending, setPending) => <MailboxForm domains={domains} create={create} onClose={onClose} pending={pending} setPending={setPending} />}
    </WriteDialog>
  );
}

function MailboxForm({
  domains,
  create,
  onClose,
  pending,
  setPending,
}: {
  domains: readonly Pick<MailDomainView, "domain">[];
  create: HostActions["createMailbox"];
  onClose: () => void;
  pending: boolean;
  setPending: (on: boolean) => void;
}) {
  const jobName = useJobName();
  const at = useAddress(domains);
  const [typed, setTyped] = useState<string>();
  const [job, setJob] = useState<SectorKey>("life");
  const write = useWrite(onClose, setPending, "LifeOS did not make the mailbox.");
  const name = (typed ?? nameOf(at.local)).trim();
  const { address } = at;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (address && name && !pending) write.send(() => create({ address, name, sector: job }));
      }}
    >
      <ModalBody>
        <AddressField at={at} domains={domains} error={write.error} disabled={pending} onChange={write.clear} />
        <Field label="Name">
          <Input value={typed ?? name} maxLength={MAILBOX_NAME_MAX} disabled={pending} onChange={(event) => setTyped(event.target.value)} />
        </Field>
        <Field label="Job">
          <ChoiceSelect label="Job" value={job} disabled={pending} options={SECTOR_KEYS.map((key) => ({ value: key, label: jobName(key) }))} onChange={setJob} />
        </Field>
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Create" pending={pending} disabled={!address || !name} />
    </form>
  );
}

/** One address and one act on it: a mailbox's new address, or an address to close. */
export function AddressDialog({
  title,
  action,
  failed,
  domains,
  domain,
  run,
  onClose,
}: {
  title: string;
  /** The verb: what it does to the address. */
  action: string;
  /** What to say when LifeOS refuses without a reason. */
  failed: string;
  domains: readonly Pick<MailDomainView, "domain">[];
  /** The domain to start on, where he has more than one. */
  domain?: string | undefined;
  run: (address: string) => Promise<unknown>;
  onClose: () => void;
}) {
  return (
    <WriteDialog title={title} onClose={onClose}>
      {(pending, setPending) => <AddressForm action={action} failed={failed} domains={domains} domain={domain} run={run} onClose={onClose} pending={pending} setPending={setPending} />}
    </WriteDialog>
  );
}

function AddressForm({
  action,
  failed,
  domains,
  domain,
  run,
  onClose,
  pending,
  setPending,
}: {
  action: string;
  failed: string;
  domains: readonly Pick<MailDomainView, "domain">[];
  domain?: string | undefined;
  run: (address: string) => Promise<unknown>;
  onClose: () => void;
  pending: boolean;
  setPending: (on: boolean) => void;
}) {
  const at = useAddress(domains, domain);
  const write = useWrite(onClose, setPending, failed);
  const { address } = at;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (address && !pending) write.send(() => run(address));
      }}
    >
      <ModalBody>
        <AddressField at={at} domains={domains} error={write.error} disabled={pending} onChange={write.clear} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel={action} pending={pending} disabled={!address} />
    </form>
  );
}

/** A new forward: the address, one of its domain's verified targets, and whether its numbered addresses go too. */
function ForwardDialog({ domains, add, onClose }: { domains: MailDomainView[]; add: HostActions["addForward"]; onClose: () => void }) {
  return (
    <WriteDialog title="New forward" onClose={onClose}>
      {(pending, setPending) => <ForwardForm domains={domains} add={add} onClose={onClose} pending={pending} setPending={setPending} />}
    </WriteDialog>
  );
}

function ForwardForm({ domains, add, onClose, pending, setPending }: { domains: MailDomainView[]; add: HostActions["addForward"]; onClose: () => void; pending: boolean; setPending: (on: boolean) => void }) {
  const at = useAddress(domains);
  const write = useWrite(onClose, setPending, "LifeOS did not add the forward.");
  const targets = domains.find((d) => d.domain === at.domain)?.verifiedForwards ?? [];
  const [picked, setPicked] = useState<string>();
  const to = picked !== undefined && targets.includes(picked) ? picked : targets[0];
  const [numbered, setNumbered] = useState(false);
  const { address } = at;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (address && to && !pending) write.send(() => add({ address, to, numbered }));
      }}
    >
      <ModalBody>
        <AddressField at={at} domains={domains} error={write.error} disabled={pending} onChange={write.clear} />
        {to ? (
          <Field label="Forward to">
            <ChoiceSelect label="Forward to" value={to} disabled={pending} options={targets.map((t) => ({ value: t, label: t }))} onChange={setPicked} />
          </Field>
        ) : null}
        <CheckRow label={at.local ? `Also ${at.local}1, ${at.local}2 and so on` : "Also its numbered addresses"} checked={numbered} disabled={pending} onCheckedChange={setNumbered} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Add" pending={pending} disabled={!address || !to} />
    </form>
  );
}
