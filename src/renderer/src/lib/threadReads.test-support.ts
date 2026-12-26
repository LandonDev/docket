import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path/posix";
import ts from "typescript";
import { DOORS } from "./threadReadsList.test-support";

/** What reads a thread this window holds by an id: the store's own reads, the hooks over them, and the doors to them. */
const READS = new Set([
  ..."useSessionMeta useSessionMetaValue useRootSessionMeta rootMetaOf useSessionTitles storeTitleOf useMetaById useSessionById useSessionChrome useSessionIfLoaded useOwnNeed useSignInNeed useSession useSessionStatus".split(" "),
  ...Object.keys(DOORS),
]);
/** The same, on `sessionStore` alone: the words are common elsewhere. */
const STORE_READS = new Set("get childrenOf ancestorsOf threadsOf environmentOf".split(" "));
/** A reader another part handed on (`acts.metaOf(id)`, a `titleOf` argument): whoever calls it chose the id. One the
 *  file declares itself is no such thing: its own body is looked at. */
const HANDED = new Set(["metaOf", "titleOf"]);
/** What asks the hosts for a thread this window does not hold. */
const ASKS = new Set("useWanted useNamed useMastersAbove useTitlesOf useThreadTitles useAgentTitle useThreadNames useLiveLink useTempcodeMailKit want named namedBy ensureMeta".split(" "));
/** A read with an asking twin (`useTitlesOf`): an ask beside it is for other ids, or it would be read through that. */
const NEVER_ASKED = new Set(["storeTitleOf"]);
/** Hooks whose argument is a function of the name they are given: `const kit = useMemo(() => …)`. */
const WRAPS = new Set(["useCallback", "useMemo", "useEffectEvent", "memo", "forwardRef", "lazy"]);

const SKIP_DIR = /^(?:__)?(?:fixtures?|previews?|proofs?|test)(?:__)?$/i;
const SKIP_FILE = /\.(?:d|test|test-support|preview|fixtures?|proofs?)\.tsx?$/;

function files(root: string, dir = ""): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return SKIP_DIR.test(entry.name) ? [] : files(root, path);
    return /\.tsx?$/.test(path) && !SKIP_FILE.test(path) ? [path] : [];
  });
}

const callee = (node: ts.Node): string => (ts.isIdentifier(node) ? node.text : ts.isPropertyAccessExpression(node) ? node.name.text : "");

function isFunction(node: ts.Node | undefined): boolean {
  if (!node) return false;
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return true;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return isFunction(node.expression);
  return ts.isCallExpression(node) && WRAPS.has(callee(node.expression)) && node.arguments.some(isFunction);
}

/** Every name a parameter binds, those taken out of an object too. */
const bound = (name: ts.BindingName): string[] => (ts.isIdentifier(name) ? [name.text] : name.elements.flatMap((each) => (ts.isOmittedExpression(each) ? [] : bound(each.name))));

/** What each exported function of a file calls its parameters. */
function exportedParameters(source: ts.SourceFile): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const inner = (node: ts.Node | undefined): ts.SignatureDeclaration | undefined =>
    !node || ts.isArrowFunction(node) || ts.isFunctionExpression(node) ? node : ts.isCallExpression(node) && WRAPS.has(callee(node.expression)) ? inner(node.arguments.find(isFunction)) : undefined;
  const add = (name: ts.Identifier, made: ts.SignatureDeclaration | undefined) => made && out.set(name.text, new Set(made.parameters.flatMap((each) => bound(each.name))));
  for (const each of source.statements) {
    if (!ts.canHaveModifiers(each) || !ts.getModifiers(each)?.some((one) => one.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isFunctionDeclaration(each) && each.name) add(each.name, each);
    else if (ts.isVariableStatement(each)) for (const one of each.declarationList.declarations) if (ts.isIdentifier(one.name)) add(one.name, inner(one.initializer));
  }
  return out;
}

/** One named function that reads threads by id with no ask for them in it or around it. `door`: it is exported (or in an
 *  exported one) and reads by an id its caller gives, so what is true of it has to be true of every caller. */
export type UnaskedRead = { at: string; reads: string[]; line: number; door: boolean };

/** A read as the list writes it. */
export const lineOf = (one: UnaskedRead): string => `${one.at}: ${one.reads.join(" ")}${one.door ? " (door)" : ""}`;

/** The reads of one file. `parts` are the functions whose caller asks for them (the list's `CALLER_ASKS`, `<file>#<name>`):
 *  in their own file, and where they are imported, a use of one is a read too, so the caller is held to it. A read is its innermost named function's (`Panel.onOpen`); an ask covers its own function and
 *  every one inside it, never the one around it. */
export function unaskedReads(file: string, text: string, parts: ReadonlySet<string> = new Set()): UnaskedRead[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const scopes = new Map<string, { reads: Set<string>; asks: boolean; line: number; door: boolean }>();
  const exported = exportedParameters(source);
  const note = (path: string[], node: ts.Node, read: string | null, call?: ts.CallExpression | null) => {
    const name = path.join(".");
    const scope = scopes.get(name) ?? { reads: new Set(), asks: false, line: 0, door: false };
    scopes.set(name, scope);
    if (read === null) scope.asks = true;
    else {
      scope.reads.add(read);
      const by = call?.arguments[0] && /^[\w$]+/.exec(call.arguments[0].getText(source))?.[0];
      if (by && exported.get(path[0] ?? "")?.has(by)) scope.door = true;
      scope.line ||= source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    }
  };
  const words = (node: ts.Node) => node.getText(source);
  const own = new Set(
    source.statements.flatMap((each) =>
      ts.isFunctionDeclaration(each) ? [each.name?.text] : ts.isVariableStatement(each) ? each.declarationList.declarations.map((one) => callee(one.name)) : [],
    ),
  );
  const imported = source.statements.flatMap((each) => {
    if (!ts.isImportDeclaration(each) || !ts.isStringLiteral(each.moduleSpecifier)) return [];
    const names = each.importClause?.namedBindings;
    const from = join(dirname(file), each.moduleSpecifier.text);
    return names && ts.isNamedImports(names) ? names.elements.filter((one) => [".ts", ".tsx"].some((end) => parts.has(`${from}${end}#${(one.propertyName ?? one.name).text}`))).map((one) => one.name.text) : [];
  });
  const mine = new Set([...imported, ...[...own].filter((name) => parts.has(`${file}#${name}`))]);
  const visit = (node: ts.Node, path: string[]): void => {
    if (ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    let here = path;
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isClassDeclaration(node)) && node.name) here = [...path, words(node.name)];
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && (!path.length || isFunction(node.initializer))) here = [...path, node.name.text];
    if (ts.isIdentifier(node)) {
      const up = node.parent;
      const of = ts.isPropertyAccessExpression(up) && up.name === node ? up : null;
      const declared = !of && "name" in up && up.name === node;
      const call = ts.isCallExpression(up) && up.expression === node ? up : of && ts.isCallExpression(of.parent) && of.parent.expression === of ? of.parent : null;
      const onStore = !!of && callee(of.expression) === "sessionStore";
      if (declared) return;
      if (ASKS.has(node.text)) {
        if (call || onStore) note(here, node, null);
      } else if (HANDED.has(node.text) ? onStore || (!!call && !own.has(node.text)) : of ? onStore && STORE_READS.has(node.text) : READS.has(node.text) || mine.has(node.text)) note(here, node, node.text, call);
      // The whole list, looked up by an id: `metas.find((m) => m.id === id)`.
      else if (node.text === "find" && of && call && /metas/i.test(words(of.expression)) && /\.id\s*===/.test(call.arguments.map(words).join())) note(here, node, "metas.find");
    }
    // The whole list, laid out by id to be looked up in: `new Map(metas.map((m) => [m.id, m]))`.
    if (ts.isNewExpression(node) && callee(node.expression) === "Map" && node.arguments?.some((each) => /\bmetas\b[^]*\.map\([^]*\.id\b/i.test(words(each)))) note(here, node, "Map(metas)");
    ts.forEachChild(node, (child) => visit(child, here));
  };
  visit(source, []);
  const asked = (name: string): boolean => {
    const path = name.split(".");
    return path.some((_, i) => scopes.get(path.slice(0, i + 1).join("."))?.asks);
  };
  return [...scopes].flatMap(([name, { reads, line, door }]) => {
    const left = asked(name) ? [...reads].filter((read) => NEVER_ASKED.has(read)) : [...reads];
    return left.length ? [{ at: `${file}#${name || "module"}`, reads: left.sort(), line, door }] : [];
  });
}

/** Whether a file reads threads past the lists: all of them with those only named, or by the ids a change brings. */
export const pastTheLists = (code: string): boolean => /\b(?:m|useSessionM)etasNamed\b|\bchanges\.ids\b|\bonMetaChange\(\(\{ ids\b/.test(code);

/** The files that do, the store itself aside. */
export const pastTheListsIn = (root: string): string[] =>
  files(root).filter((file) => file !== "lib/tcserver/store.ts" && pastTheLists(readFileSync(join(root, file), "utf8"))).sort();

/** Every one of a renderer's source tree, the store itself aside: it is what they read. */
export function unaskedReadsIn(root: string, parts: ReadonlySet<string>): UnaskedRead[] {
  return files(root)
    .filter((file) => file !== "lib/tcserver/store.ts")
    .sort()
    .flatMap((file) => unaskedReads(file, readFileSync(join(root, file), "utf8"), parts));
}
