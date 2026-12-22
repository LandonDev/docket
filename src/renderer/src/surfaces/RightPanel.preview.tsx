// bun run ui:preview src/renderer/src/surfaces/RightPanel.preview.tsx#PanelPreview --shot --fresh
// Exports PanelPreview, PanelHeaderPreview and RepoPanelPreview (the repos a thread opened). Static shots show the selected pill at rest;
// resize gestures and the panel or tab's motion need a live page.
import { PanelHeader, RightPanelFrame } from "./RightPanel";
import { ChangesView } from "../chrome/rail/ChangesPanel";
import { changesPreviewCases, repoPreviewCases } from "../chrome/rail/ChangesPanel.fixtures";
import { OWN_CHECKOUT, RepoHead, type RepoChoice } from "../chrome/rail/RepoHead";
import { FilesPreview } from "../chrome/FileTree.fixtures";
import { useSashKeys } from "../hooks/useSashKeys";
import type { Section } from "../lib/rightPanel";

const noop = () => {};
const sections: Section[] = ["agents", "activity", "computer", "changes", "notes", "files", "build", "debug"];

export function PanelHeaderPreview({ width, sections, value }: { width: number; sections: Section[]; value: Section }) {
  return (
    <div className="flex flex-col" style={{ width }}>
      <div className="h-10 border-b border-border" />
      <div className="flex h-40 flex-col border-l border-border bg-sidebar">
        <PanelHeader sections={sections} value={value} onChange={noop} onClose={noop} width={width} />
      </div>
    </div>
  );
}

function PanelCase({ width, section, state }: { width: number; section: "changes" | "files"; state: number }) {
  const sashKeys = useSashKeys({ label: "Resize panel", orientation: "vertical", value: width, min: 260, max: 640, getSpan: () => width, direction: -1, onChange: noop, onReset: noop });
  return (
    <div className="flex h-[420px] w-max max-w-full justify-end ps-2">
      <RightPanelFrame width={width} sections={sections} section={section} sashKeys={sashKeys} onChange={noop} onClose={noop}>
        {section === "files" ? <FilesPreview /> : <ChangesView {...changesPreviewCases[state].props} />}
      </RightPanelFrame>
    </div>
  );
}

export function PanelPreview() {
  return (
    <div className="flex flex-col gap-4">
      {changesPreviewCases.map(({ name }, state) => (
        <section key={name}>
          <h2 className="mb-2 text-xs text-muted-foreground">{name}</h2>
          <PanelCase width={[260, 320, 480, 320][state] ?? 320} section="changes" state={state} />
        </section>
      ))}
      <section>
        <h2 className="mb-2 text-xs text-muted-foreground">Files</h2>
        <PanelCase width={320} section="files" state={0} />
      </section>
    </div>
  );
}

const ONE: RepoChoice[] = [{ id: "a", name: "field-notes" }];
const TWO: RepoChoice[] = [...ONE, { id: "b", name: "field-notes-website-and-docs" }];
const OWN: RepoChoice[] = [{ id: OWN_CHECKOUT, name: "field-notes" }, { id: "b", name: "website" }];

function RepoCase({ name, width = 320, section = "changes", state = "working", choices, value = "a", job = true }: { name: string; width?: number; section?: "changes" | "files"; state?: keyof typeof repoPreviewCases; choices: RepoChoice[]; value?: string; job?: boolean }) {
  const sashKeys = useSashKeys({ label: "Resize panel", orientation: "vertical", value: width, min: 260, max: 640, getSpan: () => width, direction: -1, onChange: noop, onReset: noop });
  const place = <RepoHead choices={choices} value={value} tip="Lands on main" onPick={noop} />;
  return (
    <section>
      <h2 className="mb-2 text-xs text-muted-foreground">{name}</h2>
      <div className="flex h-[400px] w-max max-w-full ps-2">
        <RightPanelFrame width={width} sections={job ? ["agents", "running", "results", "changes", "notes", "files"] : ["agents", "running", "changes", "notes", "files", "build"]} section={section} sashKeys={sashKeys} onChange={noop} onClose={noop}>
          {section === "files" ? <FilesPreview place={place} /> : <ChangesView {...repoPreviewCases[state]} place={place} />}
        </RightPanelFrame>
      </div>
    </section>
  );
}

export function RepoPanelPreview() {
  return (
    <div className="flex flex-wrap gap-6">
      <RepoCase name="One opened repo, edits and commits" choices={ONE} />
      <RepoCase name="One opened repo, all committed" choices={ONE} state="committed" />
      <RepoCase name="Two opened repos, the long name at 260" choices={TWO} value="b" width={260} />
      <RepoCase name="A code thread that opened a second repo" choices={OWN} value="b" job={false} />
      <RepoCase name="Its own checkout first: branch, Sync and a pull request" choices={OWN} value={OWN_CHECKOUT} state="own" job={false} />
      <RepoCase name="The same at 260" choices={OWN} value={OWN_CHECKOUT} state="own" job={false} width={260} />
      <RepoCase name="A repo that cannot be read" choices={TWO} state="unread" />
      <RepoCase name="A comparison that failed, a long target" choices={ONE} state="uncompared" />
      <RepoCase name="A repo opened to read" choices={ONE} state="read" />
      <RepoCase name="Files, two opened repos" choices={TWO} section="files" />
    </div>
  );
}
