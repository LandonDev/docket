import { useProjectPolicy } from "../project/start";
import { Fragment, lazy, Suspense, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Blocks, ChevronRight, Settings } from "../../../chrome/icons";
import { Tip, TruncateTip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { ModalBody, ModalPanel } from "../../../chrome/Modal";
import { Dialog, DialogTrigger } from "../../../components/ui/dialog";
import { Input } from "../../../components/ui/input";
import type { FramePorts } from "../../ports";
import { workspaceLayout } from "../layout";
import { tabAppearance } from "../layout/appearance";
import { WorkspaceGlyph } from "../../../chrome/WorkspaceGlyph";
import { normalizeProjectPath } from "../../../lib/recents";
import { RunningMark } from "../../RunningMark";
import { workspaceRows } from "../../frame/rows";
import { keyHint } from "../../../lib/keys";
import { usePageMarks } from "../doors/pageMarks";
import { usePagesKey } from "../doors/shortcut";
import { EntryButton } from "../doors/EntryButton";
import { ProjectSettings, Unavailable } from "../project/ProjectSettings";
import { canRelease, matchingHome, outOfReach, useHomes } from "../project/homes";
import { sectorName } from "../../../work/shell/actions";
import { ProjectCode } from "./ProjectCode";
import type { CodeKey, JobKey } from "../../identity";
import { addedRoute } from "./project";
import { RepoChanges } from "./RepoChanges";
import { projectPages, matches, markRead, selected, type Item } from "./directory";
import { useDirectory } from "./useDirectory";
import { useReviewsMounted } from "../reviews/door";
import { PageControls } from "./PageControls";
import { FavoriteStar, useFavorites, usePageLayout } from "./favorites";
import { reviewsProjects } from "../workspaceMenu/actions";
import "./pages.css";

// A sheet he opens now and then: its code loads at the press.
const ReviewProjects = lazy(() => import("../projects/Review").then(m => ({ default: m.Review })));

export function Pages({ ports }: { ports: FramePorts }) {
  usePageLayout(ports);
  useProjectPolicy(ports);
  const model = useDirectory(ports);
  const reviewsPage = useReviewsMounted();
  const marks = usePageMarks();
  const [added, setAdded] = useState<{ project: JobKey; repo: CodeKey } | null>(null);
  useLayoutEffect(() => {
    if (!added) return;
    const route = addedRoute(ports.identity.tabs, added.project, added.repo);
    setAdded(null);
    ports.navigate(route ?? { version: 2, kind: "workspace", workspaceKey: added.project });
  }, [added, ports]);
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<string | null>(null);
  const homes = useHomes(open || !!settings, ports.identity);
  function showProject(sector: string) {
    setOpen(false);
    setSettings(sector);
  }
  const [filter, setFilter] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  usePagesKey(() => { setFilter(""); setChosen(null); setOpen(true); });
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const other = model.jobs.find((c) => c.key === chosen);
  const across = model.groups.slice(model.current ? 1 : 0);
  const groups = other ? [{ name: other.name, items: projectPages(other.tab, undefined, reviewsPage) }, ...across] : model.groups;
  const stars = useFavorites(other ?? model.current);
  const job = (other ?? model.job)?.tab.job;
  const links = ports.workspaceLinks;
  const settingsJob = model.jobs.find(c => c.key === "job:" + settings)?.tab.job;
  const sector = job?.copies[0]?.sector;
  const unavailable = job && links && outOfReach(job, links, matchingHome(homes.list, job));
  const retry = () => {
    if (job) links.retry(job);
    homes.reload();
  };
  function addedRepo(project: JobKey, repo: CodeKey) {
    setSettings(null);
    setOpen(false);
    setAdded({ project, repo });
  }
  const query = filter.trim().toLowerCase();
  const showSettings = job && sector && links && "project settings".includes(query);
  const missing = other ? [] : homes.list?.homes.filter(h => canRelease(h) &&
    !model.jobs.some(c => c.key === "job:" + h.sector) && sectorName(h.sector).toLowerCase().includes(query)) ?? [];
  const showAdd = "add code".includes(filter.trim().toLowerCase());
  const visible = groups.map((group) => ({ ...group, items: group.items.filter((item) => matches(item, filter)) }));
  const filesOffline = unavailable && visible[0]?.items.some(item => item.id === "files");
  if (filesOffline) visible[0].items = visible[0].items.filter(item => item.id !== "files");
  const first = visible.flatMap(group => group.items).find(item => !(unavailable && item.repo));
  const repos = job && ports.workspaceLinks ? visible[0]?.items.filter(item => item.repo) ?? [] : [];
  const code = job && ports.workspaceLinks && (showAdd || repos.length > 0);
  if (code) visible[0].items = visible[0].items.filter(item => !item.repo);
  const showOffline = filesOffline || (unavailable && code);
  const jobs = other
    ? []
    : model.jobs.filter(
        (job) =>
          job !== model.job &&
          ((job.name + " pages").toLowerCase().includes(filter.trim().toLowerCase()) ||
            (!model.job && projectPages(job.tab, undefined, reviewsPage).some((item) => matches(item, filter)))),
      );

  const showRead = matches(markRead, query);
  const layout = useSyncExternalStore(workspaceLayout.subscribe, workspaceLayout.getSnapshot);
  const looks = open && jobs.length ? workspaceRows(ports.identity,
    new Set(jobs.map(job => normalizeProjectPath(job.w.path))), new Set(), new Map(), {}) : [];

  function glyph(key: JobKey | CodeKey) {
    const legacy = looks.find(row => row.key === key)?.glyph ?? key;
    return tabAppearance(key, legacy, layout.look?.(key)).glyph;
  }

  function browse(key: string | null) {
    setChosen(key);
    if (list.current) list.current.scrollTop = 0;
    const job = model.jobs.find((c) => c.key === key);
    if (!job || !projectPages(job.tab, undefined, reviewsPage).some((item) => matches(item, filter))) setFilter("");
    field.current?.focus();
  }
  // Review projects is of the job whose pages are listed: the one in front, or the one he browsed to.
  const inView = (other ?? model.current)?.tab;
  const [reviewing, setReviewing] = useState<JobKey | null>(null);
  const reviewJob = reviewing && ports.identity.groups.get(reviewing);
  const blocked = (item: Item) => item.to !== "reviewProjects" ? model.unavailable(item)
    : inView && reviewsProjects(inView) ? undefined : "This workspace is out of reach.";
  function visit(item: Item) {
    if (blocked(item)) return;
    setOpen(false);
    if (item.to === "reviewProjects") return setReviewing(inView?.job?.key ?? null);
    marks.prepare(item.id);
    model.open(item);
  }
  return (
    <>
      <PageControls model={model} />
      {model.repoPage}
      {model.changes && <RepoChanges {...model.changes} />}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            setSettings(null);
            setFilter("");
            setChosen(null);
          }
        }}
      >
        <Tip label="Pages" shortcut={keyHint("mod+shift+P")}><DialogTrigger render={<Button size="sm" variant="ghost" aria-label="Pages" aria-description={marks.top ? "New activity" : undefined} className="one-pages" />}>
          <Blocks /> <span>Pages</span>{marks.top}
        </DialogTrigger></Tip>
        <ModalPanel
          title="Pages"
          instant
          initialFocus={field}
          className="page-directory top-[max(0.5rem,10dvh)] translate-y-0 starting:translate-y-0 max-h-[calc(100dvh-max(0.5rem,10dvh)-0.5rem)] max-w-[calc(100%-1rem)] sm:max-w-[480px]"
        >
          <ModalBody className="shrink-0 gap-3 pb-3">
            <Input
              ref={field}
              aria-label="Find a page"
              placeholder="Find a page"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                if (list.current) list.current.scrollTop = 0;
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && !event.repeat) {
                  // Search opens destinations. Marking all threads read needs its own button press.
                  if (!filter.trim()) return;
                  if (first) visit(first);
                  else if (showSettings) showProject(sector);
                  else if (jobs.length === 1) browse(jobs[0]!.key);
                }
              }}
            />
          </ModalBody>
          <div
            ref={list}
            className="flex min-h-0 flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-contain px-4 pb-4"
          >
            {other && (
              <Button className="self-start" variant="ghost" size="sm" onClick={() => browse(null)}>
                All pages
              </Button>
            )}
            {visible.map(
              (group, index) => (
                <Fragment key={index}>
                  {(group.items.length > 0 || (index === 0 && (showSettings || showOffline))) && (
                    <section className="shrink-0">
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <TruncateTip text={group.name}><h3 className="mb-1 truncate px-1 text-xs font-medium text-muted-foreground">
                        {group.name}
                        </h3></TruncateTip>
                        {index === 0 && showSettings && (
                          <Button variant="ghost" size="sm" className="shrink-0 gap-1 text-muted-foreground"
                            aria-label="Project settings" onClick={() => showProject(sector)}>
                            <Settings /> Project settings
                          </Button>
                        )}
                      </div>
                      <div className="page-items grid grid-cols-2 gap-x-2 gap-y-0.5">
                        {group.items.map((item) => (
                          <div key={item.id} className="flex min-w-0 items-center rounded-md has-aria-current:bg-foreground/7">
                            <EntryButton item={item} visit={visit} unavailable={blocked(item)}
                              description={marks.description(item.id)} current={selected(item, model.route)}>
                              {marks.label(item.id, item.label)}
                              {typeof item.to !== "string" && item.to.kind === "chats" && ports.running?.has(item.to.workspaceKey) && <RunningMark />}
                            </EntryButton>
                            {item.favorite && <FavoriteStar stars={stars} id={item.favorite} label={item.label} />}
                          </div>
                        ))}
                      </div>
                      {index === 0 && showOffline && <Unavailable retry={retry} />}
                    </section>
                  )}
                  {index === 0 && code && !unavailable && job && links && (
                    <ProjectCode model={links} job={job} items={repos} unavailable={model.unavailable} stars={stars} visit={visit}
                      showAdd={showAdd} onAdded={addedRepo} rail={ports.rail} />
                  )}
                </Fragment>
              ),
            )}
            {jobs.length > 0 && (
              <section className="shrink-0">
                <h3 className="mb-1 px-1 text-xs font-medium text-muted-foreground">Workspaces</h3>
                {jobs.map((job) => (
                  <Button
                    key={job.key}
                    variant="ghost"
                    size="sm"
                    onClick={() => browse(job.key)}
                    className="flex h-7 w-full justify-start gap-2 px-1 font-normal"
                    aria-label={job.name + " pages"}
                  >
                    <WorkspaceGlyph {...glyph(job.key)} projectKey={job.key} className="size-3.5 shrink-0" />
                    <span className="truncate">{job.name}</span>
                    <ChevronRight className="ms-auto" />
                  </Button>
                ))}
              </section>
            )}
            {missing.length > 0 && (
              <section>
                <h3 className="mb-1 px-1 text-xs font-medium text-muted-foreground">Project homes</h3>
                {missing.map(h => (
                  <Button key={h.sector} variant="ghost" size="sm" className="w-full justify-start"
                    onClick={() => showProject(h.sector)}>
                    <Settings /> {sectorName(h.sector)}
                    <span className="ms-auto text-muted-foreground">{h.status === "removed" ? "Removed" : "Missing"}</span>
                  </Button>
                ))}
              </section>
            )}
            {showRead && (
              <div className="shrink-0 border-t border-border pt-2">
                <Button size="sm" variant="ghost" className="px-1 font-normal" onClick={() => visit(markRead)}>
                  {markRead.label}
                </Button>
              </div>
            )}
            {!showRead && !code && !first && !showSettings && !filesOffline && !missing.length && !jobs.length && (
              <p role="status" className="px-1 py-2 text-[13px] text-muted-foreground">
                No matching pages
              </p>
            )}
          </div>
        </ModalPanel>
      </Dialog>
      {reviewJob?.kind === "job" && (
        <Suspense fallback={null}>
          <ReviewProjects job={reviewJob} identity={ports.identity} onClose={() => setReviewing(null)} />
        </Suspense>
      )}
      {settings && links && (
        <ProjectSettings key={settings} name={settingsJob?.home?.name ?? settingsJob?.copies[0]?.name ?? sectorName(settings)} sector={settings}
          job={settingsJob ?? undefined} homes={homes} links={links} onAdded={addedRepo} close={() => setSettings(null)} />
      )}
    </>
  );
}
