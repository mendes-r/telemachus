// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CallDetails, Markdown, Readable } from "../../src/ui/readable.js";
import { isMarkdown, sameData, startsStructured, structured } from "../../src/ui/structured-text.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement("div");
  document.body.replaceChildren(host);
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));
const show = (node: ReactElement) => {
  act(() => root.render(node));
  return host;
};

describe("text that is really data", () => {
  it("is a set of fields or a list of them, fenced or not", () => {
    expect(structured('{"a":1}')).toEqual({ a: 1 });
    expect(structured('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(structured('[{"a":1}]')).toEqual([{ a: 1 }]);
  });

  it.each(["Draft v1", "[1]", "42", "{ not json", 'Here it is: {"a":1}', "[]"])("leaves %s as the text it is", (text) =>
    expect(structured(text)).toBeUndefined(),
  );

  it("is the same data in any order and layout", () => {
    expect(sameData('{"a":1,"b":[{"c":2,"d":3}]}', '{ "b": [{ "d": 3, "c": 2 }], "a": 1 }')).toBe(true);
    expect(sameData('{"a":1}', '{"a":2}')).toBe(false);
    expect(sameData("x", "x")).toBe(false);
  });

  it("is recognised while it is still being written", () => {
    for (const text of ["{", '{"ver', '```json\n{\n  "a"', '[{"a'])
      expect([text, startsStructured(text)]).toEqual([text, true]);
    for (const text of ["Hello", "[link](x)", "```ts\nconst a = {", "{braces} in prose"])
      expect([text, startsStructured(text)]).toEqual([text, false]);
  });

  it("holds plain lines and Markdown, told apart", () => {
    expect(isMarkdown("src/__tests__/a.ts")).toBe(false);
    expect(isMarkdown("one\ntwo")).toBe(true);
  });
});

describe("Readable", () => {
  it("shows fields by name with their line breaks, however deep, and marks those handed on", () => {
    const text = JSON.stringify({
      pass: true,
      draft: "# Notes\n\n- one\n- two",
      issues: [{ where: "a.ts", why: "first\nsecond" }],
      tags: [],
    });
    const el = show(createElement(Readable, { text, handedOn: ["draft"] }));
    expect([...el.querySelectorAll(".fields")[0]!.children].map((f) => f.querySelector("dt")!.textContent)).toEqual([
      "pass",
      "draft (handed on)",
      "issues",
      "tags",
    ]);
    expect(el.textContent).not.toContain("\\n");
    expect(el.textContent).toContain("yes");
    expect(el.querySelector("h4")!.textContent).toBe("Notes");
    expect(el.textContent).toContain("first\nsecond");
  });

  it("keeps a backslash the model meant", () => {
    const el = show(createElement(Readable, { text: "Split on `\\n` in C:\\new\\table" }));
    expect(el.querySelector("code")!.textContent).toBe("\\n");
    expect(el.textContent).toContain("C:\\new\\table");
  });
});

describe("Markdown", () => {
  it("never runs HTML, loads an image or follows a script link", () => {
    const text =
      '<img src=x onerror="alert(1)"><script>alert(1)</script>\n\n![chart](https://evil.test/a.png) [go](javascript:alert(1)) [ok](https://example.com)';
    const el = show(createElement(Markdown, { text }));
    expect(el.querySelector("img, script")).toBeNull();
    expect(el.textContent).toContain("[image: chart]");
    expect([...el.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://example.com"]);
  });

  it("shows every backslash, and draws nothing from the character after it", () => {
    const text = "In C:\\_build\\.cache\\out match \\.ts$, not \\*this\\*, on \\\\server.";
    const el = show(createElement(Markdown, { text }));
    expect(el.textContent.trim()).toBe(text);
    expect(el.querySelector("em")).toBeNull();
  });

  it("keeps backslashes out of the names and links around them", () => {
    const el = show(createElement(Markdown, { text: "![a\\_b](x.png) [the\\_docs](https://example.com/a\\_b)" }));
    expect(el.textContent.trim()).toBe("[image: a\\_b] the\\_docs");
    expect(el.querySelector("a")!.getAttribute("href")).toBe("https://example.com/a_b");
  });

  it("leaves code as it is, and ends a line at a backslash that ends one", () => {
    const el = show(createElement(Markdown, { text: "`\\_a\\.b`\\\nnext\n\n```\n\\_c\\.d\\\\e\n```" }));
    expect([...el.querySelectorAll("code")].map((c) => c.textContent)).toEqual(["\\_a\\.b", "\\_c\\.d\\\\e\n"]);
    expect(el.querySelector("br")).not.toBeNull();
    expect(el.querySelector("p")!.textContent).toBe("\\_a\\.b\nnext");
  });

  it("offers to copy a block of code", () => {
    const el = show(createElement(Markdown, { text: "```sh\nnpm test\n```" }));
    expect(el.querySelector(".code-block pre")!.textContent).toBe("npm test\n");
    expect(el.querySelector("button")!.textContent).toBe("Copy");
  });
});

describe("CallDetails", () => {
  it("shows what a tool was given and answered with real line breaks", () => {
    const el = show(
      createElement(CallDetails, { tool: "write_file", args: { path: "a", content: "x\n\ty" }, result: "" }),
    );
    expect([...el.querySelectorAll("pre")].map((p) => p.textContent)).toEqual(["a", "x\n\ty", "Nothing"]);
  });

  it("reads an MCP tool's data as fields, and shows a file exactly as it is", () => {
    const result = '{"body":"one\\ntwo"}';
    expect(show(createElement(CallDetails, { tool: "docs__get", args: {}, result })).textContent).toContain("one\ntwo");
    expect(show(createElement(CallDetails, { tool: "read_file", args: {}, result })).textContent).toContain(result);
  });
});
