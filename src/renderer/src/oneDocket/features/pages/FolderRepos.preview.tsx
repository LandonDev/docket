// bun scripts/ui-preview.ts src/renderer/src/oneDocket/features/pages/FolderRepos.preview.tsx#FolderReposPreview --fresh --shot --shot-widths 1440,390
// A project that is a folder of repos, as the Changes and Plan dialogs draw it, and one with no repo in it.
import type { ReactNode } from "react";
import { FolderRepos, LoadingRepos } from "./FolderRepos";

const repos = ["Launcher", "Server", "Website with a long name that a narrow dialog has to cut"].map(name => ({ name, path: "/client/" + name }));

const Panel = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="w-full max-w-[480px] rounded-2xl bg-popover shadow-popover">
    <h2 className="px-5 pt-4 text-sm font-medium">{title}</h2>
    <div className="px-2 pt-4 pb-5">{children}</div>
  </section>
);

export function FolderReposPreview() {
  return (
    <div className="flex flex-col gap-6 p-6">
      <Panel title="Changes in Client"><FolderRepos label="Client" repos={repos} environmentId="preview" open={() => {}} /></Panel>
      <Panel title="Plan in Client"><FolderRepos label="Client" repos={repos} environmentId="preview" /></Panel>
      <Panel title="Changes in Notes"><FolderRepos label="Notes" repos={[]} environmentId="preview" open={() => {}} /></Panel>
      <Panel title="Changes in Client"><LoadingRepos /></Panel>
    </div>
  );
}
