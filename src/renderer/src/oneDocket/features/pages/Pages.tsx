import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { Blocks, ChevronRight, Folder } from "../../../chrome/icons";
import { Tip, TruncateTip } from "../../../components/tip";
import { Button } from "../../../components/ui/button";
import { ModalBody, ModalPanel } from "../../../chrome/Modal";
import { Dialog, DialogTrigger } from "../../../components/ui/dialog";
import { Input } from "../../../components/ui/input";
import type { FramePorts } from "../../ports";
import { keyHint } from "../../../lib/keys";
import { usePageMarks } from "../doors/pageMarks";
import { usePagesKey } from "../doors/shortcut";
import { ProjectCode } from "./ProjectCode";
import type { CodeKey, JobKey } from "../../identity";
import { addedRoute } from "./project";
import { RepoChanges } from "./RepoChanges";
import { projectPages, matches, selected, type Item } from "./directory";
import { useDirectory } from "./useDirectory";
import { PageControls } from "./PageControls";
import { FavoriteStar, useFavorites, usePageLayout } from "./favorites";
import "./pages.css";

export function Pages({ ports }: { ports: FramePorts }) {
  usePageLayout(ports);
  const model = useDirectory(ports);
  const marks = usePageMarks();
  const [added, setAdded] = useState<{ project: JobKey; repo: CodeKey } | null>(null);
  useLayoutEffect(() => {
    if (!added) return;
    const route = addedRoute(ports.identity.tabs, added.project, added.repo);
    setAdded(null);
    ports.navigate(route ?? { version: 2, kind: "workspace", workspaceKey: added.project });
  }, [added, ports]);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  usePagesKey(() => { setFilter(""); setChosen(null); setOpen(true); });
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const other = model.jobs.find((c) => c.key === chosen);
  const across = model.groups.slice(model.current ? 1 : 0);
  const groups = other ? [{ name: other.name, items: projectPages(other.tab) }, ...across] : model.groups;
  const stars = useFavorites(other ?? model.current);
  const job = (other ?? model.job)?.tab.job;
  const showAdd = "add code".includes(filter.trim().toLowerCase());
  const visible = groups.map((group) => ({ ...group, items: group.items.filter((item) => matches(item, filter)) }));
  const first = visible.flatMap((group) => group.items)[0];
  const repos = job && ports.workspaceLinks ? visible[0]?.items.filter(item => item.repo) ?? [] : [];
  const code = job && ports.workspaceLinks && (showAdd || repos.length > 0);
  if (code) visible[0].items = visible[0].items.filter(item => !item.repo);
  const jobs = other
    ? []
    : model.jobs.filter(
        (job) =>
          job !== model.job &&
          ((job.name + " pages").toLowerCase().includes(filter.trim().toLowerCase()) ||
            (!model.job && projectPages(job.tab).some((item) => matches(item, filter)))),
      );

  function browse(key: string | null) {
    setChosen(key);
    if (list.current) list.current.scrollTop = 0;
    const job = model.jobs.find((c) => c.key === key);
    if (!job || !projectPages(job.tab).some((item) => matches(item, filter))) setFilter("");
    field.current?.focus();
  }
  function visit(item: Item) {
    setOpen(false);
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
          className="page-directory max-h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] sm:max-w-[480px]"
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
                  if (!filter.trim() || first?.to === "read") return;
                  if (first) visit(first);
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
                  {group.items.length > 0 && (
                    <section className="shrink-0">
                      <TruncateTip text={group.name}><h3 className="mb-1 truncate px-1 text-xs font-medium text-muted-foreground">
                        {group.name}
                      </h3></TruncateTip>
                      <div className="page-items grid grid-cols-2 gap-x-2 gap-y-0.5">
                        {group.items.map((item) => (
                          <div key={item.id} className="flex min-w-0 items-center rounded-md has-aria-current:bg-foreground/7">
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={"Open " + item.label}
                              aria-description={marks.description(item.id)}
                              aria-current={selected(item, model.route) || undefined}
                              className="h-7 min-w-0 flex-1 justify-start gap-2 px-1 font-normal"
                              onClick={() => visit(item)}
                            >
                              <item.icon className="text-muted-foreground" />
                              {marks.label(item.id, item.label)}
                            </Button>
                            {item.favorite && <FavoriteStar stars={stars} id={item.favorite} label={item.label} />}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                  {index === 0 && code && job && ports.workspaceLinks && (
                    <ProjectCode model={ports.workspaceLinks} job={job} items={repos} stars={stars} visit={visit}
                      showAdd={showAdd} onAdded={(project, repo) => {
                        setOpen(false);
                        setAdded({ project, repo });
                      }} />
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
                    <Folder />
                    <span className="truncate">{job.name}</span>
                    <ChevronRight className="ms-auto" />
                  </Button>
                ))}
              </section>
            )}
            {!code && !first && !jobs.length && (
              <p role="status" className="px-1 py-2 text-[13px] text-muted-foreground">
                No matching pages
              </p>
            )}
          </div>
        </ModalPanel>
      </Dialog>
    </>
  );
}
