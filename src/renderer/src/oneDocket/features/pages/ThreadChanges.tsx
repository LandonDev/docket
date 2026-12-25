import { useEffect, useState } from "react";
import { Counts, FileName, folderHints } from "../../../chrome/rail/changeRows";
import { Button } from "../../../components/ui/button";
import { gitDiffIndex, type GitDiffIndex } from "../../../lib/fs";
import { registry } from "../../../lib/connection";
import type { Checkout } from "./RepoChanges";
import { LoadingChanges } from "./LoadingChanges";

// A fenced checkout is outside the catalog. The general Changes panel
// resolves a catalog path, which would read this window's own disk here.
// Only the thread's server can name the files in its private worktree.
export function ThreadChanges({ target, heading = "This thread", open }: { target: Checkout; heading?: string | null; open(path: string): void }) {
  const { environmentId, cwd } = target;
  const [index, setIndex] = useState<GitDiffIndex | null>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    setIndex(undefined);
    if (!registry.holds(environmentId)) { setIndex(null); return; }
    void gitDiffIndex(environmentId, cwd).then(
      value => { if (live) setIndex(value); },
      () => { if (live) setIndex(null); },
    );
    return () => { live = false; };
  }, [environmentId, cwd, attempt]);
  if (index === undefined) return <LoadingChanges />;
  if (!index) return (
    <div className="flex items-center gap-2 px-3 text-[13px]" role="status">
      Changes are out of reach.
      <Button size="sm" variant="secondary" onClick={() => retry(n => n + 1)}>Retry</Button>
    </div>
  );
  const hints = folderHints(index.files.map(file => file.relative));
  return (
    <div className="min-h-0 overflow-x-hidden overflow-y-auto">
      {heading && <h3 className="px-3 py-2 text-[13px] font-medium">{heading}</h3>}
      {!index.files.length && <p className="px-3 text-[13px] text-muted-foreground">No changes</p>}
      {index.files.map(file => (
        <Button key={file.relative} size="sm" variant="ghost" className="w-full justify-between gap-2 px-3 font-normal"
          aria-label={"Open the diff of " + file.relative} onClick={() => open(file.path)}>
          <FileName relative={file.relative} hint={hints.get(file.relative)} />
          <Counts status={file.status} additions={file.additions} deletions={file.deletions} />
        </Button>
      ))}
    </div>
  );
}
