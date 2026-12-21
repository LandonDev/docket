import { Button } from "@renderer/components/ui/button";
import { Input } from "@renderer/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@renderer/components/ui/select";
import type { BranchList } from "../lib/tcserver/types";
import { Field } from "./DialogField";

/**
 * The two fields that name a worktree's branch and what a new branch forks from, in the New project dialog and a
 * project's settings (ProjectDialogs.tsx). One Docket's New worktree (oneDocket/features/project) takes the branch
 * field and `branchExists`; its start is a picker of its own that filters.
 */

export function branchExists(list: BranchList | null, name: string): boolean {
  if (!list || !name) return false;
  return (
    list.locals.includes(name) ||
    list.remotes.includes(name) ||
    list.remotes.includes(`origin/${name}`)
  );
}

function suggestionsFor(list: BranchList | null, needle: string): string[] {
  if (!list) return [];
  const q = needle.trim().toLowerCase();
  if (!q) return [];
  const all = [...new Set([...list.locals, ...list.remotes])];
  return all
    .filter((b) => b !== needle && b.toLowerCase().includes(q))
    .slice(0, 4);
}

export function BranchField({
  value,
  onChange,
  branches,
  placeholder,
  hint,
}: {
  value: string;
  onChange: (v: string) => void;
  branches: BranchList | null;
  placeholder?: string;
  hint?: string;
}) {
  const suggestions = suggestionsFor(branches, value);
  return (
    <div className="flex flex-col gap-1.5">
      <Field label="Branch" hint={hint}>
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          spellCheck={false}
          autoCapitalize="off"
          className="font-mono"
        />
      </Field>
      {suggestions.length ? (
        <div className="flex flex-wrap gap-1">
          {suggestions.map((b) => (
            <Button key={b} type="button" variant="ghost" size="xs" className="font-mono text-muted-foreground" onClick={() => onChange(b)}>
              {b}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function BaseRefField({
  value,
  onChange,
  branches,
}: {
  value: string;
  onChange: (v: string) => void;
  branches: BranchList | null;
}) {
  const head = branches?.current ? `Current HEAD (${branches.current})` : "Current HEAD";
  const groups = (
    [
      ["Local", branches?.locals ?? []],
      ["Remote", branches?.remotes ?? []],
    ] as const
  ).filter(([, names]) => names.length);
  const items = [{ value: "@head", label: head }, ...groups.flatMap(([, names]) => names.map((b) => ({ value: b, label: b })))];
  return (
    <Field label="Start from">
      <Select
        items={items}
        value={value}
        onValueChange={(next) => {
          if (typeof next === "string") onChange(next);
        }}
      >
        <SelectTrigger className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="@head">{head}</SelectItem>
          </SelectGroup>
          {groups.map(([group, names]) => (
            <SelectGroup key={group}>
              <SelectLabel>{group}</SelectLabel>
              {names.map((b) => (
                <SelectItem key={`${group}:${b}`} value={b}>
                  {b}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
