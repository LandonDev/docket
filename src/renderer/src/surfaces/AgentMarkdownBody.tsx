/**
 * The markdown renderer behind AgentMarkdown (./AgentMarkdown.tsx): streamdown,
 * the remark and rehype chain (lib/markdownPipeline.ts), the code and mermaid
 * blocks and the links. A chunk of its own (`markdownBodyReady`), asked for as
 * the shell loads, so the unified stack is not in the window's first paint.
 */
import {
  isValidElement,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Streamdown,
  useIsCodeFenceIncomplete,
  type Components,
} from "streamdown";
import type { PluggableList } from "unified";
import { CodeBlock } from "./CodeBlock";
import { Button } from "../components/ui/button";
import { Bone, Region } from "../components/bones";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { FileRefMenu } from "./FileRefMenu";
import { createLazyMermaidPlugin } from "./mermaidPlugin";
import { cachedParse, restoreHast } from "../lib/markdownCache";
import { createBlockSplitter, FILE_FRAGMENT, MARKDOWN_REHYPE_PLUGINS, MARKDOWN_REMARK_PLUGINS } from "../lib/markdownPipeline";
import { openFenceParse } from "../lib/openFence";
import { pressLink } from "../lib/links/press";
import { onRawLoaded, rawLoaded } from "../lib/rehypeRawLazy";
import { StreamRevealContext, type StreamReveal } from "../lib/streamReveal";
import { parseFileHref, parseLinkHref, type LinkHref } from "../lib/paths";
import type { OpenFileFn } from "../lib/search";
import { threadIdFromHref } from "../lib/threadMentions";
import { useColorScheme } from "../hooks/useColorScheme";
import { useTranscriptThread } from "./transcriptSession";
import { guestChipOf, lifeosLinkOf, type LifeosLink } from "./lifeosLink";
import { guestChipChunk, lifeosChipChunk } from "./chunks";
import { FileOpenContext, LinksOutContext, SelectSessionContext } from "./markdownContext";

/** A mail or a person an answer names (`#lifeos:` links), as a chip; its words alone until the chunk lands. */
function LifeosLinkChip({ link, children }: { link: LifeosLink; children: ReactNode }) {
  const Chip = lifeosChipChunk.loaded()?.LifeosChip;
  const [, landed] = useState(0);
  useEffect(() => {
    if (!Chip) void lifeosChipChunk.load().then(() => landed((n) => n + 1), () => undefined);
  }, [Chip]);
  return Chip ? <Chip link={link}>{children}</Chip> : <span>{children}</span>;
}

/** A guest link a thread named by its chip, as its chip; its words alone until the chunk lands. */
function GuestLinkChip({ id, children }: { id: string; children: ReactNode }) {
  const Chip = guestChipChunk.loaded()?.GuestChip;
  const [, landed] = useState(0);
  useEffect(() => {
    if (!Chip) void guestChipChunk.load().then(() => landed((n) => n + 1), () => undefined);
  }, [Chip]);
  return Chip ? <Chip id={id} /> : <span>{children}</span>;
}

const MERMAID_BASE_CONFIG = {
  startOnLoad: false,
  securityLevel: "strict",
  suppressErrorRendering: true,
} as const;

const mermaid = createLazyMermaidPlugin({
  config: {
    ...MERMAID_BASE_CONFIG,
    theme: "dark",
  },
});

const MARKDOWN_PLUGINS = { mermaid };

// Settled blocks parse through the render cache (lib/markdownCache.ts):
// the parser is bypassed and the last rehype step hands back the cached
// tree, so a remount is a lookup. The tree gets there from the parse
// worker (lib/markdownParse.ts): a settled row waits for its answer and
// never runs the parser on this thread. Streaming blocks keep the plain
// lists (lib/markdownPipeline.ts, shared with the worker). Both pairs are
// module constants: streamdown keys its processor cache and Block memo on
// plugin identity.
// An open code fence is made a tree without the parser: it is read again at every step (lib/openFence.ts).
const STREAMING_REMARK_PLUGINS: PluggableList = [...MARKDOWN_REMARK_PLUGINS, openFenceParse];
const CACHED_REMARK_PLUGINS: PluggableList = [...MARKDOWN_REMARK_PLUGINS, cachedParse];
const CACHED_REHYPE_PLUGINS: PluggableList = [...MARKDOWN_REHYPE_PLUGINS, restoreHast];

/** Opens what a thread's link names, wherever it lies (lib/links/open.ts, loaded at the first press). A text with no thread (a note's preview) opens it as its own file. */
function openAt(onOpenFile: OpenFileFn, href: LinkHref, thread: { cwd?: string; threadHost?: string; sessionId?: string }) {
  if (thread.threadHost) return pressLink({ ...href, ...thread, onOpenFile });
  onOpenFile(href.path, href.line ? { line: href.line, column: href.column } : undefined);
}

const LANGUAGE_FROM_EXT: Record<string, string> = {
  sh: "bash",
  zsh: "bash",
  py: "python",
  rb: "ruby",
  rs: "rust",
  ts: "typescript",
  js: "javascript",
  md: "markdown",
  yml: "yaml",
  cs: "csharp",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
};

type MarkdownLinkProps = ComponentProps<"a"> & { node?: unknown };

export function MarkdownLink({
  href,
  children,
  className,
  node: _node,
  onClick,
  ...props
}: MarkdownLinkProps) {
  const { cwd, onOpenFile } = useContext(FileOpenContext);
  const { sessionId, threadHost } = useTranscriptThread();
  const onSelectSession = useContext(SelectSessionContext);
  const threadId = threadIdFromHref(href);
  // Where links out are off, only a thread's link is drawn as one: the rest are their words (LinksOutContext).
  const linksOut = useContext(LinksOutContext);
  if (!linksOut && !threadId) return <>{children}</>;
  const lifeos = lifeosLinkOf(href);
  if (lifeos) return <LifeosLinkChip link={lifeos}>{children}</LifeosLinkChip>;
  const guest = guestChipOf(href);
  if (guest) return <GuestLinkChip id={guest}>{children}</GuestLinkChip>;
  const target = href?.startsWith(FILE_FRAGMENT) ? href.slice(FILE_FRAGMENT.length) : href;
  const file = target && !threadId ? parseLinkHref(target, cwd) : undefined;
  if (file && onOpenFile) {
    return (
      <FileRefMenu target={file.path} computer={file.computer} cwd={cwd} onOpenFile={onOpenFile}>
        <button type="button" role="link" className="focus-ring cursor-pointer text-link underline-offset-2 hover:underline"
          onClick={() => openAt(onOpenFile, file, { cwd, threadHost, sessionId })}>
          {children}
        </button>
      </FileRefMenu>
    );
  }
  if (!threadId && (!href || !/^https?:\/\//i.test(href))) return <>{children}</>;

  return (
    <a
      href={href}
      className={`text-link underline-offset-2 hover:underline ${className ?? ""}`}
      {...props}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        if (threadId && onSelectSession) {
          event.preventDefault();
          onSelectSession(threadId);
          return;
        }
        if (!href || !/^https?:\/\//i.test(href)) {
          event.preventDefault();
        }
      }}
    >
      {children}
    </a>
  );
}

type MarkdownCodeProps = ComponentProps<"code"> & { node?: unknown };

/** Inline code this short never breaks: a split pill reads as two. Longer
 *  code may wrap, each piece drawn as a whole pill (box-decoration-clone). */
const SHORT_TOKEN = 40;

function MarkdownCode({
  children,
  className,
  node,
  ...props
}: MarkdownCodeProps) {
  const incomplete = useIsCodeFenceIncomplete();
  const block = Object.prototype.hasOwnProperty.call(props, "data-block");
  if (!block) {
    const text = textContent(children);
    const fileName = inlineFileName(text);
    const { cwd, onOpenFile } = useContext(FileOpenContext);
    const { sessionId, threadHost } = useTranscriptThread();
    const file = fileName ? parseFileHref(text, cwd) : undefined;
    const open = file && onOpenFile ? () => openAt(onOpenFile, file, { cwd, threadHost, sessionId }) : undefined;
    const code = (
      <code
        {...props}
        className={`rounded-sm bg-muted px-1 py-px font-mono text-[calc(1em-1px)] text-foreground box-decoration-clone ${
          text.length <= SHORT_TOKEN ? "whitespace-nowrap" : ""
        } ${
          open ? "focus-ring cursor-pointer decoration-muted-foreground underline-offset-2 hover:underline" : ""
        } ${className ?? ""}`}
        role={open ? "link" : undefined}
        tabIndex={open ? 0 : undefined}
        onClick={open}
        onKeyDown={
          open
            ? (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  open();
                }
              }
            : undefined
        }
      >
        {children}
      </code>
    );
    return file ? <FileRefMenu target={file.path} cwd={cwd} onOpenFile={onOpenFile}>{code}</FileRefMenu> : code;
  }

  const meta = codeMeta(node);
  const fence = parseCodeFence(className, meta);
  if (fence.language.toLowerCase() === "mermaid") {
    return (
      <MermaidBlock code={textContent(children)} incomplete={incomplete} />
    );
  }
  // Line numbers only when the fence asks: `lineNumbers`, or a start line.
  const lineNumbers =
    !/\bnoLineNumbers\b/.test(meta) && (/\blineNumbers\b/.test(meta) || fence.startLine !== undefined);

  return (
    <CodeBlock
      className={className}
      code={textContent(children)}
      incomplete={incomplete}
      language={fence.language}
      label={fence.filePath ? <MarkdownCodePath path={fence.filePath} /> : undefined}
      lineNumbers={lineNumbers}
      startLine={fence.startLine}
    />
  );
}

const MARKDOWN_COMPONENTS = {
  a: MarkdownLink,
  code: MarkdownCode,
} satisfies Components;

/**
 * A text drawn by streamdown. `settled` reads through the hast cache; while it
 * streams, the row's reveal paces its words in.
 */
export function MarkdownBody({
  text,
  settled,
  reveal,
  className,
}: {
  text: string;
  settled: boolean;
  reveal: StreamReveal;
  className: string;
}) {
  // The reveal and its plugin list are the row's own: streamdown keys its
  // processor and Block memo on plugin identity.
  const [streamingRehype] = useState<PluggableList>(() => [...MARKDOWN_REHYPE_PLUGINS, reveal.plugin]);
  // A streaming row splits only the text after its last closed block
  // (lib/markdownPipeline.ts): the blocks before it are the ones it gave last.
  const [splitBlocks] = useState(createBlockSplitter);
  // The window loads the HTML parser the first time a block it parses itself
  // holds HTML (lib/rehypeRawLazy.ts). A row drawn before it landed with a
  // `<` in its text draws again, once: streamdown's memo hears no other way.
  const rawIn = useSyncExternalStore(onRawLoaded, rawLoaded);
  const [raw, setRaw] = useState({ loaded: rawIn, redraw: false });
  if (rawIn !== raw.loaded) setRaw({ loaded: rawIn, redraw: rawIn && text.includes("<") });
  return (
    <StreamRevealContext.Provider value={settled ? null : reveal}>
      <Streamdown
        key={raw.redraw ? "raw" : undefined}
        className={className}
        components={MARKDOWN_COMPONENTS}
        controls={false}
        parseMarkdownIntoBlocksFn={splitBlocks}
        // streamdown's memo ignores the plugin lists: the settle reaches it
        // through this flag, which stays on through the last fade.
        isAnimating={!settled}
        plugins={MARKDOWN_PLUGINS}
        remarkPlugins={settled ? CACHED_REMARK_PLUGINS : STREAMING_REMARK_PLUGINS}
        rehypePlugins={settled ? CACHED_REHYPE_PLUGINS : streamingRehype}
      >
        {text}
      </Streamdown>
    </StreamRevealContext.Provider>
  );
}

/** A fenced `mermaid` block, drawn by the lazy plugin; exported for its test. */
export function MermaidBlock({
  code,
  incomplete,
}: {
  code: string;
  incomplete: boolean;
}) {
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const colorScheme = useColorScheme();

  useEffect(() => {
    if (incomplete) {
      setSvg(null);
      setFailed(false);
      return;
    }
    let cancelled = false;
    // A redraw (a change of theme, of the place's scheme) keeps the drawn diagram until the new one replaces it: the
    // transcript never drops it to a bone and back (R1-O8).
    setFailed(false);
    const id = `mermaid-${Math.abs(hashCode(code)).toString(36)}-${Date.now().toString(36)}`;
    void mermaid
      .getMermaid({
        ...MERMAID_BASE_CONFIG,
        theme: colorScheme === "light" ? "default" : "dark",
      })
      .render(id, code)
      .then((result) => {
        if (cancelled) return;
        setSvg(result.svg);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [code, incomplete, colorScheme]);

  if (incomplete || failed) {
    return (
      <CodeBlock code={code} incomplete={incomplete} language="mermaid" />
    );
  }

  // A diagram has no words to measure: one block while it draws, and its height is the picture's own (snap).
  return (
    <Region loading={!svg} label="Loading diagram" snap bones={<Bone className="h-32 w-full rounded-lg" />}>
      {svg ? (
        <div
          className="mermaid-block overflow-x-auto rounded-lg [--scrollbar-inset:var(--radius-lg)] border border-border bg-card p-3"
          data-streamdown="mermaid-block"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : null}
    </Region>
  );
}

function hashCode(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

function codeMeta(node: unknown): string {
  if (!node || typeof node !== "object" || !("properties" in node)) return "";
  const properties = node.properties;
  if (
    !properties ||
    typeof properties !== "object" ||
    !("metastring" in properties)
  ) {
    return "";
  }
  return typeof properties.metastring === "string" ? properties.metastring : "";
}

function textContent(value: ReactNode): string {
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (Array.isArray(value)) return value.map(textContent).join("");
  if (isValidElement<{ children?: ReactNode }>(value)) {
    return textContent(value.props.children);
  }
  return "";
}

function parseCodeFence(
  className: string | undefined,
  meta: string,
): {
  language: string;
  startLine?: number;
  filePath?: string;
} {
  const raw = className?.match(/\blanguage-([^\s]+)/)?.[1] ?? "";
  const metaStart = meta.match(/\bstartLine=(\d+)/);
  const metaStartLine = metaStart ? Number(metaStart[1]) : undefined;

  const citation = raw.match(/^(\d+):(\d+):(.+)$/);
  if (citation) {
    const filePath = citation[3];
    const fileName = filePath.split(/[/\\]/).filter(Boolean).pop() ?? filePath;
    return {
      language: languageFromFileName(fileName),
      startLine: Number(citation[1]),
      filePath,
    };
  }

  if (/[/\\]/.test(raw)) {
    const fileName = raw.split(/[/\\]/).filter(Boolean).pop() ?? raw;
    return {
      language: languageFromFileName(fileName),
      startLine: metaStartLine,
      filePath: raw,
    };
  }

  return { language: raw, startLine: metaStartLine };
}

function MarkdownCodePath({ path }: { path: string }) {
  const { cwd, onOpenFile } = useContext(FileOpenContext);
  const { sessionId, threadHost } = useTranscriptThread();
  const file = parseFileHref(path, cwd);
  if (!file || !onOpenFile) {
    return <span className="markdown-code-path">{path}</span>;
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="link"
            size="xs"
            className="markdown-code-path h-auto max-w-full justify-start px-0 font-normal text-muted-foreground hover:text-foreground"
            onClick={() => openAt(onOpenFile, file, { cwd, threadHost, sessionId })}
          />
        }
      >
        <span className="truncate">{path}</span>
      </TooltipTrigger>
      <TooltipContent>{file.path}</TooltipContent>
    </Tooltip>
  );
}

function languageFromFileName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower === "dockerfile") return "dockerfile";
  if (lower === "makefile") return "makefile";
  const ext = lower.includes(".")
    ? lower.slice(lower.lastIndexOf(".") + 1)
    : lower;
  return LANGUAGE_FROM_EXT[ext] ?? ext;
}

function inlineFileName(value: string): string | undefined {
  const text = value.trim();
  if (!text || text.length > 240 || /\s/.test(text)) return undefined;

  const withoutLocation = text.replace(
    /(?::\d+(?::\d+)?|#L\d+(?:-L\d+)?)$/,
    "",
  );
  const fileName = withoutLocation.split(/[/\\]/).filter(Boolean).pop();
  if (!fileName || !/^[\w@+().-]+$/.test(fileName)) return undefined;

  const lower = fileName.toLowerCase();
  if (
    lower === "dockerfile" ||
    lower === "makefile" ||
    lower === "gemfile" ||
    lower === "license"
  ) {
    return fileName;
  }

  const extension = fileName.split(".").pop();
  return extension && /^[a-z][a-z0-9+-]{0,11}$/i.test(extension)
    ? fileName
    : undefined;
}
