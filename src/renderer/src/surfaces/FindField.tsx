import type { Ref } from "react";
import { ChevronDown, ChevronUp, Search, X } from "../chrome/icons";
import { Button } from "../components/ui/button";
import { GroupInput, InputGroup } from "../components/ui/input";
import { findCount } from "../lib/runConsole";

/** Find over an xterm (a console's output, a server's terminal): the word, how many places hold it, and the steps
 *  between them. Enter goes on, ⇧Enter goes back, Escape closes. */
export function FindField({
  ref,
  label,
  query,
  hit,
  onQuery,
  onStep,
  onClose,
  className,
}: {
  ref?: Ref<HTMLInputElement>;
  label: string;
  query: string;
  hit: { at: number; count: number };
  onQuery: (text: string) => void;
  onStep: (back: boolean) => void;
  onClose: () => void;
  className?: string;
}) {
  return (
    <InputGroup
      className={className}
      leading={<Search className="size-3.5 text-muted-foreground" />}
      trailing={
        <>
          <span aria-live="polite" className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {findCount(hit.count, hit.at, query)}
          </span>
          <Button variant="ghost" size="icon-xs" aria-label="Previous match" disabled={hit.count === 0} onClick={() => onStep(true)}>
            <ChevronUp />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="Next match" disabled={hit.count === 0} onClick={() => onStep(false)}>
            <ChevronDown />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="Close Find" onClick={onClose}>
            <X />
          </Button>
        </>
      }
    >
      <GroupInput
        ref={ref}
        aria-label={label}
        placeholder="Find"
        value={query}
        spellCheck={false}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onStep(!e.shiftKey);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      />
    </InputGroup>
  );
}
