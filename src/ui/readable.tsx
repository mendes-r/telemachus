import { memo, useState, type ComponentProps } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { isMcpTool } from "../engine/tool-names.js";
import { shownBackslashes } from "./shown-backslashes.js";
import { isMarkdown, structured } from "./structured-text.js";

/** A block of code, with a button that copies it. */
export function CodeBlock(props: ComponentProps<"pre">) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="code-block">
      <button
        type="button"
        onClick={(e) => {
          const code = e.currentTarget.nextElementSibling?.textContent ?? "";
          navigator.clipboard?.writeText(code.replace(/\n$/, "")).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            },
            () => {},
          );
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
      <pre>{props.children}</pre>
    </div>
  );
}

/**
 * How Markdown is drawn. Headings rank under the panel's own. An image is named and never loaded: its address is the
 * model's, and asking for it would tell another site that this Run is being read.
 */
const COMPONENTS: Components = {
  h1: ({ children }) => <h4>{children}</h4>,
  h2: ({ children }) => <h4>{children}</h4>,
  h3: ({ children }) => <h5>{children}</h5>,
  h4: ({ children }) => <h6>{children}</h6>,
  h5: ({ children }) => <h6>{children}</h6>,
  h6: ({ children }) => <h6>{children}</h6>,
  a: ({ href, children }) =>
    href ? (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    ) : (
      <>{children}</>
    ),
  img: ({ alt, src }) => <span className="markdown-image">[image: {alt || String(src ?? "")}]</span>,
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  table: ({ children }) => (
    <div className="markdown-table">
      <table>{children}</table>
    </div>
  ),
};
const PLUGINS = [remarkGfm, shownBackslashes];

/** A model's text as Markdown. HTML in it is shown as text, never run. Drawn again only when the text changes. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  );
});

/** One value of a set of fields, as a person reads it. */
function Value({ value }: { value: unknown }) {
  if (typeof value === "string") {
    if (value === "") return <span className="field-empty">empty</span>;
    return isMarkdown(value) ? <Markdown text={value} /> : <>{value}</>;
  }
  if (typeof value === "boolean") return <>{value ? "yes" : "no"}</>;
  if (value === null || value === undefined) return <span className="field-empty">none</span>;
  if (Array.isArray(value))
    return value.length === 0 ? (
      <span className="field-empty">none</span>
    ) : (
      <ul>
        {value.map((item, i) => (
          <li key={i}>
            <Value value={item} />
          </li>
        ))}
      </ul>
    );
  if (typeof value === "object") return <Fields value={value as Record<string, unknown>} />;
  return <>{String(value)}</>;
}

/** Named values, each under its name. The fields named in `handedOn` are marked. */
export function Fields({ value, handedOn = [] }: { value: Record<string, unknown>; handedOn?: string[] }) {
  return (
    <dl className="fields">
      {Object.entries(value).map(([name, v]) => (
        <div key={name}>
          <dt>
            {name}
            {handedOn.includes(name) && " (handed on)"}
          </dt>
          <dd>
            <Value value={v} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Text a model wrote: its fields when it is a set of them, and Markdown otherwise. */
export const Readable = memo(function Readable({ text, handedOn }: { text: string; handedOn?: string[] }) {
  const data = structured(text);
  if (!data) return <Markdown text={text} />;
  return Array.isArray(data) ? <Value value={data} /> : <Fields value={data} handedOn={handedOn} />;
});

/** What a tool was called with and what it answered, with their own line breaks. */
export function CallDetails({ tool, args, result }: { tool: string; args: unknown; result: string }) {
  const given = Object.entries((args ?? {}) as Record<string, unknown>);
  // Only an MCP tool answers in data. A file or a command's output is shown exactly as it is, JSON or not.
  const data = isMcpTool(tool) ? structured(result) : undefined;
  return (
    <div className="call-details">
      {given.map(([name, value]) => (
        <div key={name}>
          <span className="call-label">{name}</span>
          {typeof value === "string" ? <pre>{value}</pre> : <Value value={value} />}
        </div>
      ))}
      <div>
        <span className="call-label">Result</span>
        {data ? <Readable text={result} /> : <pre>{result || "Nothing"}</pre>}
      </div>
    </div>
  );
}
