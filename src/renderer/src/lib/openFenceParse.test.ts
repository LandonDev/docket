import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified, type PluggableList } from "unified";
import { describe, expect, it } from "vitest";
import { MARKDOWN_REHYPE_PLUGINS, MARKDOWN_REMARK_PLUGINS } from "./markdownPipeline";
import { openFence, openFenceParse } from "./openFence";

/** The streaming row's chain, with and without the short way. */
const chain = (extra: PluggableList) =>
  unified()
    .use(remarkParse)
    .use([...MARKDOWN_REMARK_PLUGINS, ...extra])
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(MARKDOWN_REHYPE_PLUGINS);
const parser = chain([]);
const short = chain([openFenceParse]);
const tree = (p: typeof parser, text: string) => p.runSync(p.parse(text), text);

const FENCES = [
  "```ts\nconst a = 1\n  b\n\n\tc\n\n- d\n| x | y |\n",
  '~~~~js title="a" lineNumbers\nx\n~~~\ny ``` z\n',
  "```\nplain\n",
  "```src/a.ts startLine=4\n<b>&amp;</b>\n``` not a close\n~~~\nq",
  "```ts  \n\n\n  a",
  "```ts\nx\n```\nafter",
  "```ts\nx\n   `````  \n",
  "```a&amp;b\nx",
  "```a\\*b\nx",
  "    ```ts\nx",
  " ```ts\n x",
  "```ts\r\nx\r\ny",
  "text\n```ts\nx",
];

describe("openFence", () => {
  it("gives the parser's tree at every prefix of every kind of fence", () => {
    let made = 0;
    for (const text of FENCES) {
      for (let end = 1; end <= text.length; end++) {
        const prefix = text.slice(0, end);
        if (openFence(prefix)) made++;
        expect(tree(short, prefix), JSON.stringify(prefix)).toEqual(tree(parser, prefix));
      }
    }
    expect(made).toBeGreaterThan(80);
  });

  it("leaves what is not one open fence to the parser", () => {
    for (const text of ["```ts", "```ts\nx\n```", "```ts\nx\n```\nafter", "```a&amp;b\nx", "```ts\r\nx", " ```ts\nx", "words"]) {
      expect(openFence(text), JSON.stringify(text)).toBeNull();
    }
  });
});
