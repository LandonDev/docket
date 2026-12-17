import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "postcss";

// Read declarations rather than matching comments, media queries or selectors.
export function oneDocketStyles() {
  const root = join(__dirname, "..", "oneDocket");
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".css"))
    .map((file) => ({ file, css: parse(readFileSync(join(root, file), "utf8")) }));
}
