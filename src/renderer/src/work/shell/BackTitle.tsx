import { ArrowLeft } from "../../chrome/icons";
import { Button } from "../../components/ui/button";

/**
 * The way back, one shape on every Work screen inside a view (docs/DESIGN.md "Project screens"; People's person page, a
 * meeting's page): a 24px arrow, where it goes, then where he is, muted. Where it goes is never cut: a narrow header
 * cuts the name after it alone, and under 26rem drops it.
 */
export function BackTitle({ back, name, onBack, keepName = false }: { back: string; name: string | undefined; onBack: () => void; keepName?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-1 font-medium text-foreground">
      <Button type="button" variant="ghost" size="icon-xs" aria-label={`Back to ${back}`} className="-ms-1.5 shrink-0 text-muted-foreground" onClick={onBack}>
        <ArrowLeft />
      </Button>
      {/* A screen with no title of its own below (`keepName`) keeps its name under 26rem and drops where it goes back
          to: the arrow, named for a reader, still says it. Else the name goes whole, never a stub, since the page's
          title says it just below. */}
      <span className={keepName && name ? "shrink-0 @max-[26rem]/viewhead:hidden" : "shrink-0"}>{back}</span>
      {name ? (
        <span className={keepName ? "min-w-0 truncate font-normal text-muted-foreground @max-[26rem]/viewhead:font-medium @max-[26rem]/viewhead:text-foreground" : "min-w-0 truncate font-normal text-muted-foreground @max-[26rem]/viewhead:hidden"}>{name}</span>
      ) : null}
    </span>
  );
}
