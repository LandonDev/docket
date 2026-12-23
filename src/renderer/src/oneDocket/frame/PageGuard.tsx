import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { coverFrame, frameCovered } from "../../lib/paneCover";
import { tagRendererError } from "../../lib/rendererErrors";
import { FailLine } from "../../surfaces/FailLine";

type Props = {
  /** The page as its header names it. */
  label: string;
  /** Opens the page again after Retry: a page forgets that it stood open when it is mounted afresh. */
  reopen?: () => void;
  /** What his way out also closes (a page whose store still says it is open). */
  leave?: () => void;
  /** The page's store says it is open, for one that can throw as the slot first mounts. */
  isOpen?: () => boolean;
  children: ReactNode;
};

/**
 * Every page that covers the frame is mounted through this (Frame.tsx `slot`). A page that throws gives its place to
 * its own header, one red line and Retry; the top row, the tabs and every way out go on, and the page can be opened
 * again. One that throws before it ever stood, with nothing open, draws nothing: he asked for no page.
 */
export class PageGuard extends Component<Props, { failed: boolean; turn: number }> {
  state = { failed: false, turn: 0 };
  private stood = false;
  private again = false;

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidMount() {
    this.stood = !this.state.failed;
  }

  componentDidCatch(error: unknown) {
    tagRendererError(error, { page: this.props.label });
  }

  private fresh = (again: boolean) => {
    this.again = again;
    if (!again) this.props.leave?.();
    this.stood = true;
    this.setState((s) => ({ failed: false, turn: s.turn + 1 }));
  };

  private reopen = () => {
    if (!this.again) return;
    this.again = false;
    this.props.reopen?.();
  };

  render() {
    const { label, children, isOpen } = this.props;
    if (!this.state.failed)
      return (
        <>
          {children}
          <Mounted key={this.state.turn} run={this.reopen} />
        </>
      );
    if (!this.stood && !isOpen?.()) return null;
    return <PageFailed label={label} retry={() => this.fresh(true)} close={() => this.fresh(false)} />;
  }
}

/** After the page beside it, so its door is there to answer. */
function Mounted({ run }: { run: () => void }) {
  useEffect(() => run(), []);
  return null;
}

/** The failed page, where the page stood: over the pane, under the top row, as every page of the frame lies. */
function PageFailed({ label, retry, close }: { label: string; retry: () => void; close: () => void }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setRoot(anchor.current?.closest<HTMLElement>(".one-window") ?? null), []);
  useLayoutEffect(() => {
    if (!root) return;
    root.setAttribute("data-show-failed", "");
    const uncover = frameCovered() ? undefined : coverFrame(close);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !(event.target instanceof Element && event.target.closest("[data-page-failed]"))) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    // A press in the top row goes where it says: the page gives way.
    const other = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".one-top")) close();
    };
    root.addEventListener("keydown", escape, true);
    root.addEventListener("click", other, true);
    return () => {
      root.removeAttribute("data-show-failed");
      uncover?.();
      root.removeEventListener("keydown", escape, true);
      root.removeEventListener("click", other, true);
    };
  }, [root]);
  return (
    <>
      <span ref={anchor} hidden />
      {root
        ? createPortal(
            <section aria-label={label} data-page-failed="" className="z-20 col-span-full row-start-2 row-end-3 flex min-h-0 min-w-0 flex-col bg-background text-[13px] leading-5">
              <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
                <Button size="icon-sm" variant="ghost" aria-label={`Back from ${label}`} autoFocus onClick={close}>
                  <ChevronLeft />
                </Button>
                <h2 className="m-0 font-medium">{label}</h2>
              </header>
              <FailLine words="Couldn't load this page" onRetry={retry} className="w-fit px-6 py-5 max-sm:px-4" />
            </section>,
            root,
          )
        : null}
    </>
  );
}
