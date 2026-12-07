import { useState, type KeyboardEvent } from "react";
import type { Invitee } from "@shared/work/meet";
import { Field, FieldRow } from "../../chrome/DialogField";
import { Star, X } from "../../chrome/icons";
import { TextCombobox } from "../../components/choice-combobox";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { cn } from "../../lib/cn";
import { Face } from "../mail/face";
import type { DirectoryPerson } from "../people/model";
import { isAddress } from "./model";

/**
 * Who a poll asks (docs/agents/work-meet.md "The maker"): picked from the job's People or typed as an address, each
 * with Must attend, which the report's best times never lose quietly. A typed address that is one of his people is
 * that person.
 */

/** A suggestion's words: the name and the address, as the row under the field reads. */
const suggestionOf = (name: string, email: string): string => `${name}, ${email}`;

/** "Maya Chen <maya@example.com>" or a bare address, read as a person asked; null when it holds no address. */
export function inviteeOf(text: string, people: readonly DirectoryPerson[]): Invitee | null {
  const bracket = /^(.*)<([^>]+)>\s*$/.exec(text.trim());
  const email = (bracket ? bracket[2]! : text).trim().toLowerCase();
  if (!isAddress(email)) return null;
  const known = people.find((p) => p.emails.some((e) => e.toLowerCase() === email));
  if (known) return { personId: known._id, name: known.name, email, must: false };
  const name = bracket?.[1]?.trim().replace(/^"|"$/g, "");
  return { name: name || email, email, must: false };
}

export function Asked({
  invitees,
  onChange,
  anyone,
  onAnyone,
  people,
  error,
}: {
  invitees: readonly Invitee[];
  onChange: (invitees: Invitee[]) => void;
  anyone: boolean;
  onAnyone: (on: boolean) => void;
  people: readonly DirectoryPerson[];
  error?: string;
}) {
  const [text, setText] = useState("");
  const [typed, setTyped] = useState<string | null>(null);
  const taken = new Set(invitees.map((p) => p.email.toLowerCase()));
  // Each of his people once for each address of theirs not asked yet.
  const offers = people.flatMap((p) => p.emails.filter((e) => !taken.has(e.toLowerCase())).map((e) => ({ text: suggestionOf(p.name, e), invitee: { personId: p._id, name: p.name, email: e.toLowerCase(), must: false } })));
  const add = (invitee: Invitee): void => {
    if (!taken.has(invitee.email)) onChange([...invitees, invitee]);
    setText("");
    setTyped(null);
  };
  const take = (): void => {
    if (!text.trim()) return;
    const invitee = inviteeOf(text, people);
    if (invitee) add(invitee);
    else setTyped("Type an address, like sam@example.com");
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>): void => {
    // Enter or a comma takes what he typed; a row picked from the list is taken by its own press.
    if ((e.key === "Enter" || e.key === ",") && !e.defaultPrevented) {
      if (e.key === "," || inviteeOf(text, people)) e.preventDefault();
      take();
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <div onKeyDown={keys}>
        <Field label="Add people" error={typed ?? error}>
          <TextCombobox
            label="Add people"
            value={text}
            placeholder="From People, or type an address"
            suggestions={offers.map((o) => o.text)}
            onChange={(next) => {
              setTyped(null);
              const picked = offers.find((o) => o.text === next);
              if (picked) add(picked.invitee);
              else setText(next);
            }}
          />
        </Field>
      </div>
      {invitees.length ? (
        <ul aria-label="People asked" className="-my-1 flex flex-col">
          {invitees.map((p, i) => (
            // Under 26rem of the sheet the address goes under the name, whole and wrapping: he checks it before Publish.
            <li key={p.email} data-invitee={p.email} className="flex min-h-8 min-w-0 items-center gap-2 text-[13px] @max-[26rem]/maker:items-start @max-[26rem]/maker:py-1">
              <span className="flex shrink-0 @max-[26rem]/maker:h-5 @max-[26rem]/maker:items-center">
                <Face name={p.name} address={p.email} size="bar" />
              </span>
              <span className="flex min-w-0 flex-1 items-baseline gap-1.5 @max-[26rem]/maker:flex-col @max-[26rem]/maker:items-start @max-[26rem]/maker:gap-0">
                <span className="max-w-full shrink-0 truncate leading-5 text-foreground @max-[26rem]/maker:whitespace-normal @max-[26rem]/maker:[overflow-wrap:anywhere]">{p.name === p.email ? p.email : p.name}</span>
                {p.name === p.email ? null : <span data-invitee-address className="min-w-0 truncate text-xs text-muted-foreground @max-[26rem]/maker:whitespace-normal @max-[26rem]/maker:[overflow-wrap:anywhere]">{p.email}</span>}
              </span>
              <Tip label={p.must ? "Must attend" : "Mark as must attend"}>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`${p.name} must attend`}
                  aria-pressed={p.must}
                  className={cn(p.must ? "text-foreground [&_svg]:fill-current" : "text-faint-foreground")}
                  onClick={() => onChange(invitees.map((x, j) => (j === i ? { ...x, must: !x.must } : x)))}
                >
                  <Star />
                </Button>
              </Tip>
              <Tip label="Remove">
                <Button variant="ghost" size="icon-xs" aria-label={`Remove ${p.name}`} className="-me-1 text-muted-foreground hover:text-destructive" onClick={() => onChange(invitees.filter((_, j) => j !== i))}>
                  <X />
                </Button>
              </Tip>
            </li>
          ))}
        </ul>
      ) : null}
      <FieldRow label="Anyone with the link may answer">
        <Switch checked={anyone} onCheckedChange={onAnyone} />
      </FieldRow>
    </div>
  );
}
