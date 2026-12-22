import { useEffect, useRef } from "react";
import { Button } from "@renderer/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@renderer/components/ui/tooltip";
import { ChevronDown } from "../icons";
import { RowsMenu } from "../menuRows";

/** One checkout the panel can show: an opened repo by its link, or the thread's own under `OWN_CHECKOUT`. */
export type RepoChoice = { id: string; name: string };
export const OWN_CHECKOUT = "own";

/** A pick brings the other repo's section, and this control anew: the keyboard stays on it. */
let pickedAt = 0;

/**
 * Which repo Changes and Files show, at the head of their first row, where the branch stands for a checkout of the
 * thread's own. One is its name; more are a menu under the same name. `tip`: where its commits go.
 */
export function RepoHead({ choices, value, tip, onPick }: { choices: readonly RepoChoice[]; value: string; tip?: string; onPick: (id: string) => void }) {
  const name = choices.find((c) => c.id === value)?.name ?? "";
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (Date.now() - pickedAt < 1_000) button.current?.focus();
    pickedAt = 0;
  }, []);
  if (choices.length < 2)
    return (
      <Tooltip>
        <TooltipTrigger render={<span data-slot="repo-head" className="min-w-0 truncate px-1.5 text-[13px] font-medium text-foreground" />}>{name}</TooltipTrigger>
        {tip ? <TooltipContent>{tip}</TooltipContent> : null}
      </Tooltip>
    );
  return (
    <RowsMenu
      label="Repos"
      tip={tip ? { label: tip } : undefined}
      trigger={
        <Button ref={button} variant="ghost" size="xs" aria-label={`Repo ${name}`} data-slot="repo-head" className="h-7 min-w-0 justify-start px-1.5 text-[13px] font-medium text-foreground">
          <span className="truncate">{name}</span>
          <ChevronDown aria-hidden className="size-3 shrink-0" />
        </Button>
      }
      rows={choices.map((c) => ({ kind: "item", id: c.id, label: c.name, checked: c.id === value }))}
      onPick={(id) => {
        pickedAt = Date.now();
        onPick(id);
      }}
    />
  );
}
