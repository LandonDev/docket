import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WhatsNewBody } from "./WhatsNewDialog";
import { BUNDLED_RELEASE } from "../lib/bundledRelease";

describe("WhatsNewBody", () => {
  it("renders the version notes without the changelog heading", () => {
    const { version } = BUNDLED_RELEASE;
    const markup = renderToStaticMarkup(
      createElement(WhatsNewBody, { version }),
    );

    expect(markup).toContain("whats-new-md");
    expect(markup).toContain(`What&#x27;s new in release ${version}`);
    expect(markup).not.toContain(`[${version}]`);
  });

  it("shows the empty state for an old donor release", () => {
    const markup = renderToStaticMarkup(createElement(WhatsNewBody, { version: "0.1.25" }));

    expect(markup).toContain("No release notes for this version");
  });
});

describe("WhatsNewBody with feed notes", () => {
  it("renders a changelog section from the feed without its heading", () => {
    const markup = renderToStaticMarkup(
      createElement(WhatsNewBody, {
        version: "9.9.9",
        markdown:
          "## [9.9.9] - 2026-09-03\n\n### Changed\n\n- First auto-updating release\n",
      }),
    );

    expect(markup).toContain("First auto-updating release");
    expect(markup).not.toContain("[9.9.9]");
  });

});
