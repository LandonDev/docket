import { Component, type ReactNode } from "react";
import { Button } from "@renderer/components/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@renderer/components/ui/empty";

/**
 * The window's last boundary, around the whole app: a render error no
 * surface boundary held would otherwise unmount everything and leave a
 * blank window. It says so in one line and offers the one way back.
 */
export class RootBoundary extends Component<
  { children: ReactNode; reload?: () => void; onFailure?: () => void; restartClassic?: () => Promise<boolean> },
  { failed: boolean; restartFailed: boolean }
> {
  state = { failed: false, restartFailed: false };

  componentDidCatch() {
    this.props.onFailure?.();
  }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const { restartClassic } = this.props;
    const reload = this.props.reload ?? (() => location.reload());
    return (
      <div role="alert" className="flex h-screen w-full flex-col bg-background">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              {this.state.restartFailed ? "Couldn’t restart. Try again." : restartClassic ? "One Docket couldn’t open." : "Something broke"}
            </EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            {restartClassic ? (
              <Button onClick={async () => {
                if (!await restartClassic()) this.setState({ restartFailed: true });
              }}>
                Restart in the old layout
              </Button>
            ) : <Button onClick={reload}>Reload window</Button>}
          </EmptyContent>
        </Empty>
      </div>
    );
  }
}
