import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PathsKept } from "../../src/ui/run-details.js";

it("says in which worktree a path's changes to a nested repository are, as its branch doesn't hold them", () => {
  const path = (first: string) => ({ first, branch: `run-${first}`, worktree: `trees/${first}`, diff: "" });
  const html = renderToStaticMarkup(
    createElement(PathsKept, { paths: [path("b"), { ...path("c"), onlyInWorktree: ["lib", "docs/site"] }] }),
  );
  expect(html).toContain("What it changed in lib and docs/site is not on that branch");
  expect(html).toContain("It is in <code>trees/c</code>");
  expect(html).not.toContain("<code>trees/b</code>");
});
