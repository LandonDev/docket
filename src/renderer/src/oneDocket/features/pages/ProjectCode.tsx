import type { JobGroup } from "../../identity";
import { CodeSection, type OnRepoAdded, type WorkspaceLinks } from "../combine";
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
  return (
    <CodeSection model={model} jobKey={job.key} onAdded={onAdded} showAdd={showAdd} row={repo => {
      const rows = items.filter(item => item.repo === repo.key);
      if (!rows.length) return null;
      return (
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
      );
    }} />
  );
}
