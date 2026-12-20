import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ComboboxContent, ComboboxEmpty, ComboboxField, ComboboxFieldInput, ComboboxFieldItem, ComboboxList } from "../../../components/ui/combobox";
import { Globe } from "../../../chrome/icons";

/**
 * The address as a field, on the kit's field combobox (a reader follows the highlighted server): it opens holding the
 * page's address, or his search words, all selected, over the thread's servers. Return on a server, an address or
 * words opens it as his act (main decides: words search, a port opens only if it is the thread's own). One that does
 * not open keeps his text and says why in the list's one muted row. Escape or a blur gives the bar back. Rides its own
 * chunk (Bar.tsx), warm before the first press.
 */
export function AddressField({ servers, current, onGo, onCancel }: { servers: number[]; current: string; onGo: (text: string) => Promise<string | null>; onCancel: (how: "escape" | "blur") => void }) {
  const [text, setText] = useState(current);
  const [refused, setRefused] = useState<string | null>(null);
  const [shut, setShut] = useState(false);
  const highlighted = useRef<string | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  // The servers while the field holds nothing of his own: empty, or still the page's address.
  const listing = !text.trim() || text === current;
  const items = listing ? servers.map((port) => `localhost:${String(port)}`) : [];
  const open = !shut && (refused !== null || items.length > 0);
  const go = (value: string): void =>
    void onGo(value).then((why) => {
      if (why === null) return;
      setRefused(why);
      setShut(false);
    });
  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel("escape");
    } else if (e.key === "Enter" && highlighted.current === undefined) {
      e.preventDefault();
      if (text === current || !text.trim()) return onCancel("escape");
      go(text);
    }
  };
  return (
    <ComboboxField
      items={items}
      mode="none"
      value={text}
      onValueChange={(next, details) => {
        if (details.reason === "item-press") return go(next);
        setText(next);
        setRefused(null);
        setShut(false);
      }}
      open={open}
      onOpenChange={(next) => setShut(!next)}
      onItemHighlighted={(value) => (highlighted.current = value as string | undefined)}
      autoHighlight={listing && !text.trim() ? "always" : false}
    >
      <ComboboxFieldInput
        ref={input}
        size="sm"
        aria-label="Address"
        placeholder="Search or enter address"
        className="text-xs"
        onKeyDown={onKey}
        onBlur={(e) => !inPopup(e.relatedTarget) && onCancel("blur")}
      />
      <ComboboxContent>
        {items.length ? <div className="px-3 pt-1 pb-1.5 text-[11px] font-medium text-muted-foreground">This thread's servers</div> : null}
        <ComboboxList aria-label="This thread's servers">
          {(value: string) => (
            <ComboboxFieldItem key={value} value={value} className="gap-2 text-xs">
              <Globe className="text-muted-foreground" />
              <span className="tabular-nums">{value}</span>
            </ComboboxFieldItem>
          )}
        </ComboboxList>
        <ComboboxEmpty className="text-xs">{refused}</ComboboxEmpty>
      </ComboboxContent>
    </ComboboxField>
  );
}

/** Focus that went to the list itself is still the field's. */
const inPopup = (to: EventTarget | null): boolean => to instanceof Element && !!to.closest('[data-slot="combobox-content"]');
