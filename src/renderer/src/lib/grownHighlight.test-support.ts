/**
 * A text in each language the transcript colours (highlightLanguages.ts LANGS), written to hold what carries over a
 * line's end in it: strings and comments of many lines, here-documents, templates, one language inside another.
 */
import { LANGS } from "./highlightLanguages";

type Lang = (typeof LANGS)[number] | "text";

const JS = `/* head
 * of many lines \`not a template\` */
import { a as b } from "./a"; // tail
const t = \`one \${b(\`in \${1 + 2}
 ner\`)} two
three\`;
label: for (const x of [1, 2n, 0xff]) { if (!(x < 1)) continue label; }
class A extends B { static #p = 1; get v() { return this.#p ?? /a[/]b\\/c/gi.test("x"); } }
const css = "a\\
b";
`;

export const SAMPLES: Record<Lang, string> = {
  typescript: `${JS}type M<T extends string = "a"> = { [K in T]?: K extends \`\${infer H}-\${string}\` ? H : never };
export abstract class C<T> implements D { constructor(private readonly x: T, y?: number) { super(); } }
@dec({ a: 1 })
enum E { A = 1 << 2, B }
const g = <T,>(x: T): x is T => x as unknown as T;
`,
  tsx: `${JS}export const V = ({ a }: { a: string }) => (
  <div className={\`x \${a}
   y\`} data-a="1" {...rest}>
    {/* a comment
        of two lines */}
    {a ? <b>&amp; text {a}</b> : <A.B<string> f={() => <i />} />}
    words <br /> more
  </div>
);
`,
  javascript: `${JS}async function* f() { yield* g(); }
const html = /* html */ \`<p class="a">\${b}</p>\`;
`,
  jsx: `${JS}const V = () => <ul>
  {xs.map((x) => <li key={x}
    onClick={() => { go(x); }}>{x} &lt;</li>)}
</ul>;
`,
  json: `{
  "a": [1, -2.5e3, true, null,
    "b\\n\\u00e9"],
  "c": { "d": {} }
}
`,
  bash: `#!/usr/bin/env bash
set -euo pipefail
cat <<'EOF' | sed "s/a/$b/" > "$OUT/x"
if $not_a_var; then # not a comment
EOF
cat <<-END
	tabbed \${x:-y} $(date +%s)
	END
for f in *.txt; do
  [[ -f "$f" && $f != a* ]] && echo "one
two $((1 + 2)) \`pwd\`" || true
done
case "$1" in a|b) x=1 ;; *) f() { local y='q
r'; } ;; esac
`,
  python: `"""A module's words
over lines."""
from a import (b,
    c)
@dec(x=1)
class A(B):
    s = f"one {b!r:>{w}} two" + r'\\d+' + b"\\x00"
    def f(self, *a: int, **k) -> "A | None":
        '''doc
        # not a comment
        '''
        q = f"""x {a[0]
            } y"""
        return [x async for x in y if x is not None] or lambda z: z
`,
  java: `package a.b;
/** A doc {@code x}
 * @param y of many lines */
@Ann(value = "a", n = 1)
public final class A<T extends B & C> extends D implements E {
  private static final String S = """
      a "block" of
      text \\
      """;
  // tail
  <R> R f(final List<? super T> x) throws IOException {
    return switch (x) { case null -> 'c'; default -> { yield 0x1FL; } };
  }
}
`,
  go: `package main
/* many
lines */
import ("fmt"; m "math")
type T[K comparable] struct { a, b int \`json:"a,omitempty"\` }
func (t *T[K]) F(x ...any) (n int, err error) {
	s := \`raw "string"
	of lines \\n\`
	go func() { ch <- 'a' }()
	for i := range 10 { fmt.Printf("%d\\n", i) }
	return
}
`,
  rust: `//! crate doc
/* outer /* nested
 */ still */
#[derive(Debug, Clone)]
pub struct A<'a, T: ?Sized> { x: &'a T }
impl<'a> A<'a, str> {
    fn f(&self) -> Result<(), Box<dyn Error>> {
        let r = r#"raw "string"
        of lines"#;
        let c = 'a'; let b = b"x\\
          y";
        println!("{x:?} {}", 1_000u64, x = r);
        'l: loop { break 'l; }
    }
}
macro_rules! m { ($($x:expr),*) => { $( $x; )* }; }
`,
  html: `<!doctype html>
<!-- a comment
 of lines -->
<style>
  /* css
   */ a > b { color: red; }
</style>
<script>
  const t = \`<p>
  \${1}</p>\`; /* js
  */
</script>
<p class="a
 b" onclick="go('x')">words &amp; more<br></p>
`,
  css: `@import url("a.css") layer(x);
/* many
 lines */
:root { --a: calc(1px + 2 * var(--b, #fff)); }
@media (min-width: 10px) and (hover) {
  a:not(.b, #c)::before > [d="e"] {
    content: "x\\
y";
    background: url(data:image/png;base64,AA==)
      no-repeat;
  }
}
`,
  sql: `-- a comment
/* many
 lines */
CREATE TABLE a (id INT PRIMARY KEY, b VARCHAR(10) DEFAULT 'x''y');
WITH c AS (SELECT a.id, count(*) FILTER (WHERE b IS NOT NULL) AS n
  FROM a LEFT JOIN d ON d.id = a.id GROUP BY 1)
INSERT INTO e SELECT * FROM c WHERE n > 1.5 AND b = 'one
two';
`,
  yaml: `# comment
a: &x
  b: "one
    two"
  c: |
    text: not a key
      # not a comment
  d: >-
    folded
    words
e: [*x, {f: 1, g: null}, 'h''i']
---
on:
  - run: |
      echo "$A"
    if: \${{ always() }}
`,
  markdown: `---
title: a
---
# Head *one*

Words with \`code\`, **bold
over lines** and [a](b "c").

\`\`\`ts
const t = \`a
\${b}\`;
\`\`\`

- item
  \`\`\`python
  """doc
  of lines"""
  \`\`\`
> quote
> <!-- html
> comment -->

| a | b |
| - | - |

    indented code
`,
  diff: `diff --git a/x b/x
index 1..2 100644
--- a/x
+++ b/x
@@ -1,2 +1,3 @@ f() {
 same
-old
+new
\\ No newline at end of file
`,
  text: `no <b> grammar here
	a tab & more

`,
};
