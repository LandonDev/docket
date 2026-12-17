import { Sidebar } from "./chrome/Sidebar";
import { AppShell, ShellBody, type ShellParts } from "./shell/AppShell";

function ClassicLayout({ rail, titleBar, panes, overlays }: ShellParts) {
  return (
    <div className="app-shell flex h-full bg-background text-foreground">
      <Sidebar {...rail} />
      <ShellBody titleBar={titleBar} panes={panes} overlays={overlays} />
    </div>
  );
}

export default function App() {
  return <AppShell Layout={ClassicLayout} />;
}
