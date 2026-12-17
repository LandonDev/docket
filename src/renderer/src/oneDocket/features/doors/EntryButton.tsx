import type { ReactNode } from "react";
import { Tip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import type { Item } from "../pages/directory";

export function EntryButton({ item, visit, unavailable, current, description, children }: {
  item: Item; visit(item: Item): void; unavailable?: string;
  current?: boolean; description?: string; children: ReactNode;
}) {
  const button = (
    <Button size="sm" variant="ghost" aria-label={"Open " + item.label}
      aria-current={current || undefined}
      aria-disabled={unavailable ? true : undefined}
      aria-description={unavailable ?? description}
      className="h-7 min-w-0 flex-1 justify-start gap-2 px-1 font-normal aria-disabled:opacity-50 pointer-coarse:min-h-11"
      onClick={unavailable ? undefined : () => visit(item)}>
      <item.icon className="text-muted-foreground" />
      {children}
    </Button>
  );
  return unavailable ? <Tip label={unavailable}>{button}</Tip> : button;
}
