import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../chrome/ConfirmDialog";
import { Plus } from "../../../chrome/icons";
import type { CodeKey, JobGroup } from "../../identity";
import { CodeSection, type OnRepoAdded, type WorkspaceLinks } from "../combine";
import { AddDialog, LinkStatus, readOnlyDescription } from "../combine/AddDialog";
import type { Item } from "./directory";
import { FavoriteStar, type useFavorites } from "./favorites";

// The directory gives each linked repo one set of pages, one star and
// the same link actions as the empty project's Code section.
export function ProjectCode({ model, job, items, stars, visit, onAdded, showAdd }: {
  model: WorkspaceLinks; job: JobGroup; items: Item[];
  stars: ReturnType<typeof useFavorites>; visit(item: Item): void;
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
        {items.map(item => {
          const repo = repos.find(row => row.key === item.repo);
          if (!repo) return null;
          return (
            <li key={item.id} className="flex min-w-0 items-center">
              <Button size="sm" variant="ghost" className="h-7 min-w-0 flex-1 justify-start gap-2 px-1 font-normal pointer-coarse:min-h-11"
                aria-label={"Open " + item.label} onClick={() => visit(item)}>
                <item.icon className="text-muted-foreground" />
                <span className="truncate">{item.label}</span>
              </Button>
              {item.favorite && <FavoriteStar stars={stars} id={item.favorite} label={item.label} />}
              {state === "ready" && item.to === "changes" && (
                <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive pointer-coarse:min-h-11"
                  aria-label={"Remove " + repo.label} onClick={() => setRemoving(repo.key)}>Remove</Button>
              )}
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
