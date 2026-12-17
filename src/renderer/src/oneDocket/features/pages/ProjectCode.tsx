import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../chrome/ConfirmDialog";
import { Plus } from "../../../chrome/icons";
import type { CodeKey, JobGroup } from "../../identity";
import { CodeSection, type OnRepoAdded, type WorkspaceLinks } from "../combine";
import { AddDialog, LinkStatus, readOnlyDescription } from "../combine/AddDialog";
import { TruncateTip } from "../../../components/tip";
import { EntryButton } from "../doors/EntryButton";
import type { Item } from "./directory";
import { FavoriteStar, type useFavorites } from "./favorites";

// The directory gives each linked repo one set of pages, one star and
// the same link actions as the empty project's Code section.
export function ProjectCode({ model, job, items, stars, visit, unavailable, onAdded, showAdd }: {
  model: WorkspaceLinks; job: JobGroup; items: Item[];
  stars: ReturnType<typeof useFavorites>; visit(item: Item): void; unavailable(item: Item): string | undefined;
  onAdded: OnRepoAdded; showAdd: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<CodeKey | null>(null);
  const repos = model.identity.tabs.find(t => t.key === job.key)?.code;
  const state = model.state(job);
  if (!repos?.length || state === "loading") {
    return <CodeSection model={model} jobKey={job.key} onAdded={onAdded} />;
  }
  const target = repos.find(repo => repo.key === removing);
  const clear = () => setRemoving(null);
  return (
    <section className="shrink-0" aria-label="Code">
      <h3 className="mb-1 px-1 text-xs font-medium text-muted-foreground">Code</h3>
      {state !== "readonly" && <LinkStatus jobs={[job]} model={model} />}
      <ul aria-description={state === "readonly" ? readOnlyDescription(job) : undefined}>
        {repos.map(repo => {
          const rows = items.filter(item => item.repo === repo.key);
          if (!rows.length) return null;
          return (
            <li key={repo.key} className="mb-2 last:mb-0">
              <div className="flex min-w-0 items-center gap-2 px-1">
                <TruncateTip text={repo.label}><h4 className="min-w-0 flex-1 truncate text-[13px] font-medium">{repo.label}</h4></TruncateTip>
                {state === "ready" && (
                  <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive pointer-coarse:min-h-11"
                    aria-label={"Remove " + repo.label} onClick={() => setRemoving(repo.key)}>Remove</Button>
                )}
              </div>
              <div className="page-items grid grid-cols-2 gap-x-2 gap-y-0.5">
                {rows.map(item => (
                  <div key={item.id} className="flex min-w-0 items-center">
                    <EntryButton item={item} visit={visit} unavailable={unavailable(item)}>
                      <span className="truncate">{item.shortLabel}</span>
                    </EntryButton>
                    {item.favorite && <FavoriteStar stars={stars} id={item.favorite} label={item.label} />}
                  </div>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      {showAdd && state === "ready" && (
        <Button size="sm" variant="ghost" className="gap-2 px-1 font-normal pointer-coarse:min-h-11"
          onClick={() => setAdding(true)}><Plus className="text-muted-foreground" />Add code…</Button>
      )}
      {adding && <AddDialog model={model} onAdded={onAdded} from={job} onClose={() => setAdding(false)} />}
      {target && state === "ready" && (
        <ConfirmDialog title={`Remove ${target.label} from ${job.label}?`}
          body="Existing threads and files will stay in place." confirmLabel="Remove" danger onCancel={clear} onDone={clear}
          onConfirm={() => model.remove({ job, code: target })} />
      )}
    </section>
  );
}
