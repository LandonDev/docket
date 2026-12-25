import { BusyLabel, Button } from "../../../components/ui/button";

/** The one press of a port's row: its page opens, or the address of one with no page is copied. `name` says which, with its port. */
export function OpenButton({ name, page, is, disabled, onClick }: { name: string; page: boolean; is: "opening" | "copied" | "failed" | null; disabled: boolean; onClick: () => void }) {
  const label = page ? "Open" : "Copy address";
  const said = is === "copied" ? "Copied" : label;
  return (
    <Button size="sm" variant="ghost" disabled={disabled} aria-label={`${said}${is === "copied" ? "" : page ? ` ${name}` : ` of ${name}`}`} onClick={onClick}>
      {/* the longer words hold the width, so "Copied" moves nothing */}
      <BusyLabel busy={is === "opening"} label={said} busyLabel={label} align="end" />
    </Button>
  );
}
