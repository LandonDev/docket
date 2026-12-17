import { Button } from "../components/ui/button";

/** The job has no matching pane to uncover. The displaced tab remains parked. */
export function EmptyWorkPane({ name, open }: { name?: string; open: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-5 text-center">
      <p className="max-w-sm break-words text-balance text-[13px] text-muted-foreground">
        {name ? `No thread open in ${name}` : "No thread open"}
      </p>
      <Button size="sm" variant="outline" onClick={open}>
        New chat
      </Button>
    </div>
  );
}
