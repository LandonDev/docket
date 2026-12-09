import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { TruncateTip } from "./tip";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import { cn } from "@renderer/lib/cn";
import { Region } from "./bones";

type ToggleChoice<T extends string> = {
  value: T;
  label: string;
  disabled?: boolean;
  /** Why it is off, on a Tooltip over the choice. */
  note?: string;
  /** Its name is on its way: `label` (the best guess) waits in bones in the choice's own place. */
  wait?: boolean;
};

/**
 * The one adapter from an options array to a single-choice `ToggleGroup`:
 * a bordered track with the chosen option filled, for the few choices a
 * dialog row shows at once (Type, Effort, Host). One option is always
 * chosen: pressing the chosen one again keeps it.
 */
function ChoiceToggle<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  fit,
  wrap,
  className,
  "aria-labelledby": labelledBy,
}: {
  label: string;
  value: T;
  options: readonly ToggleChoice<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Shrink to the row's room: the chosen label reads whole, the others are cut at 72px with an ellipsis (a long one
   *  further if the row needs it), so a short one stays whole; each keeps its whole name for a reader, and a cut one
   *  says it whole on hover. */
  fit?: boolean;
  /** Wrap onto a second line where the row is too narrow for every choice, each label whole (a dialog's Type at
   *  400px); on one line it draws as it would without. */
  wrap?: boolean;
  /** The track's own classes last: a container query that wraps it only where its row is narrow (capture's foot). */
  className?: string;
  "aria-labelledby"?: string;
}) {
  return (
    <ToggleGroup
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      value={[value]}
      onValueChange={(next) => {
        const picked = next[0] as T | undefined;
        if (picked !== undefined && picked !== value) onChange(picked);
      }}
      disabled={disabled}
      size="xs"
      spacing={0.5}
      // 32px, a select's height, the choices filling it inside the 2px inset (26px, as a segmented tab fills its list).
      className={cn("h-8 rounded-lg border border-input p-0.5", fit && "min-w-0 max-w-full", wrap && "h-auto min-h-8 max-w-full flex-wrap", className)}
    >
      {options.map((option) => {
        // A name on its way waits inline in its own place, in bones from the guess, and comes in over them.
        const words = option.wait === undefined ? option.label : (
          <Region inline loading={option.wait} label="" bones={option.label}>
            {option.wait ? null : option.label}
          </Region>
        );
        const item = (
          <ToggleGroupItem key={option.value} value={option.value} disabled={option.disabled} className={cn(wrap ? "h-6.5 px-2" : "h-full px-2", fit && cn("min-w-0 max-w-18 data-pressed:max-w-none", option.label.length > 8 && "shrink data-pressed:shrink-0"))}>
            {fit ? (
              <TruncateTip text={option.label}>
                <span className="min-w-0 truncate">{words}</span>
              </TruncateTip>
            ) : (
              words
            )}
          </ToggleGroupItem>
        );
        // A disabled button takes no pointer, so its note hangs on a wrapper.
        return option.note ? (
          <Tooltip key={option.value}>
            <TooltipTrigger render={<span data-choice-note className="inline-flex h-full" />}>{item}</TooltipTrigger>
            <TooltipContent>{option.note}</TooltipContent>
          </Tooltip>
        ) : (
          item
        );
      })}
    </ToggleGroup>
  );
}

export { ChoiceToggle, type ToggleChoice };
