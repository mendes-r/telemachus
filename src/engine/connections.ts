/**
 * Connections, and the one environment every Provider reads (ADR 0014): the shell, then this machine's Connections,
 * then the Workspace's `.env`. Connections are kept in `~/.telemachus/settings.json` and hold no keys or tokens.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import type { Env } from "./providers.js";
import { EngineError } from "./runs.js";
import type { Provider } from "./workflow-schema.js";

/** Where this machine's Connections are kept, for every Workspace. */
export const defaultSettingsFile = () => join(homedir(), ".telemachus", "settings.json");

/** The values a Connection may hold, by Provider. All are addresses or names: nothing here is a secret. */
export const CONNECTION_VALUES = {
  "azure-openai": ["AZURE_OPENAI_API_INSTANCE_NAME", "AZURE_OPENAI_API_VERSION"],
  ollama: ["OLLAMA_BASE_URL"],
  copilot: ["GH_HOST"],
} satisfies Partial<Record<Provider, string[]>>;

export type ConnectionProvider = keyof typeof CONNECTION_VALUES;

/** This machine's Connections: every value a Connection may hold, empty when not set. */
export type Connections = Record<ConnectionProvider, Record<string, string>>;

/** Where a value was found. */
export type ValueSource = "shell" | "machine" | "workspace";

export interface Environment {
  /**
   * The merged values. One object for as long as Telemachus runs, changed in place when a Connection is saved, so
   * whoever was handed it reads the new values.
   */
  readonly values: Env;
  /** Where the value of `name` comes from; undefined when it is not set anywhere. */
  sourceOf(name: string): ValueSource | undefined;
  /** What this machine's settings file holds now. */
  connections(): Connections;
  /**
   * Saves some of one Provider's Connection values and applies them to `values`. An empty value removes it; a value
   * not given is kept. Throws EngineError `invalid-connection`, saving nothing, for anything but a value a Connection
   * may hold: a key or token above all.
   */
  saveConnection(provider: string, values: unknown): Connections;
}

export interface EnvironmentOptions {
  workspaceDir: string;
  /** Where this machine's Connections are kept. */
  settingsFile: string;
  /** The environment Telemachus was started in. */
  shell?: Env;
}

type Layer = [ValueSource, Env];

/** Later layers win, except that an empty value never hides one that is set. */
function merge(layers: Layer[]) {
  const values: Env = {};
  const sources = new Map<string, ValueSource>();
  for (const [source, layer] of layers)
    for (const [name, value] of Object.entries(layer)) {
      if (!value && values[name]) continue;
      values[name] = value;
      if (value) sources.set(name, source);
    }
  return { values, sources };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The whole settings file. Throws when it is there but isn't a JSON object. */
function readSettings(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  const settings: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(settings)) throw new Error("not a JSON object");
  return settings;
}

/** Renamed into place, so a crash never leaves half a file. */
function writeSettings(file: string, settings: Record<string, unknown>) {
  mkdirSync(dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  renameSync(draft, file);
}

/** Only the values a Connection may hold: whatever else was written into the file by hand is left alone. */
function connectionsIn(settings: Record<string, unknown>): Connections {
  const saved = isRecord(settings.connections) ? settings.connections : {};
  return Object.fromEntries(
    Object.entries(CONNECTION_VALUES).map(([provider, names]) => {
      const entry = saved[provider];
      const valueOf = (name: string) => (isRecord(entry) && typeof entry[name] === "string" ? entry[name] : "");
      return [provider, Object.fromEntries(names.map((name) => [name, valueOf(name)]))];
    }),
  ) as Connections;
}

/** The set values of every Connection, as environment variables. */
const asEnv = (connections: Connections): Env =>
  Object.fromEntries(
    Object.values(connections)
      .flatMap((values) => Object.entries(values))
      .filter(([, value]) => value),
  );

/** How the keys and tokens the Providers use begin. */
const TOKEN = /^(sk-|gh[opsur]_|github_pat_)/i;
/** A user name or password in an address: `https://me:secret@host`. */
const CREDENTIALS = /^([a-z][\w+.-]*:\/\/)?[^/?#]*@/i;

const refuse = (why: string) => new EngineError("invalid-connection", why);

/** The values to save for one Provider, trimmed. */
function checked(provider: string, values: unknown): [ConnectionProvider, [string, string][]] {
  if (!Object.hasOwn(CONNECTION_VALUES, provider)) throw refuse(`Provider "${provider}" has no Connection values`);
  const id = provider as ConnectionProvider;
  const allowed: string[] = CONNECTION_VALUES[id];
  if (!isRecord(values)) throw refuse("Send the values as an object of names and text");
  const entries = Object.entries(values).map(([name, value]): [string, string] => {
    if (!allowed.includes(name))
      throw refuse(
        `A ${provider} Connection holds only ${allowed.join(", ")}, not ${name}. Keys and tokens go in the environment or the Workspace's .env file.`,
      );
    if (typeof value !== "string") throw refuse(`${name} must be text`);
    const trimmed = value.trim();
    if (TOKEN.test(trimmed) || CREDENTIALS.test(trimmed))
      throw refuse(
        `${name} looks like it holds a key, token or password, which is never stored. Put it in the environment or the Workspace's .env file.`,
      );
    return [name, trimmed];
  });
  return [id, entries];
}

/**
 * Reads the three sources. The shell and the `.env` file are read once, at start; the settings file again at each
 * save, since Telemachus in another Workspace writes it too.
 */
export function openEnvironment({ workspaceDir, settingsFile, shell = process.env }: EnvironmentOptions): Environment {
  const dotenv = join(workspaceDir, ".env");
  const fromFile: Env = existsSync(dotenv) ? parseEnv(readFileSync(dotenv, "utf8")) : {};
  const values: Env = {};
  let sources = new Map<string, ValueSource>();
  const apply = (connections: Connections) => {
    const merged = merge([
      ["workspace", fromFile],
      ["machine", asEnv(connections)],
      ["shell", shell],
    ]);
    for (const name of Object.keys(values)) if (!(name in merged.values)) delete values[name];
    Object.assign(values, merged.values);
    sources = merged.sources;
  };
  const connections = () => {
    try {
      return connectionsIn(readSettings(settingsFile));
    } catch (e) {
      console.warn(`Ignoring ${settingsFile}: ${(e as Error).message}`);
      return connectionsIn({});
    }
  };
  apply(connections());

  return {
    values,
    sourceOf: (name) => sources.get(name),
    connections,
    saveConnection(provider, given) {
      const [id, entries] = checked(provider, given);
      let settings: Record<string, unknown>;
      try {
        settings = readSettings(settingsFile);
      } catch (e) {
        throw refuse(
          `${settingsFile} can't be read, so it is left as it is: fix or delete it. ${(e as Error).message}`,
        );
      }
      const all: Record<string, unknown> = isRecord(settings.connections) ? { ...settings.connections } : {};
      const before = all[id];
      const entry: Record<string, unknown> = isRecord(before) ? { ...before } : {};
      for (const [name, value] of entries) {
        if (value) entry[name] = value;
        else delete entry[name];
      }
      if (Object.keys(entry).length > 0) all[id] = entry;
      else delete all[id];
      writeSettings(settingsFile, { ...settings, connections: all });
      const saved = connectionsIn({ connections: all });
      apply(saved);
      return saved;
    },
  };
}

/** An environment as it is given, with no Connections behind it: what an engine not told otherwise reads. */
export function fixedEnvironment(values: Env): Environment {
  return {
    values,
    sourceOf: (name) => (values[name] ? "shell" : undefined),
    connections: () => connectionsIn({}),
    saveConnection() {
      throw refuse("Connections can't be saved: no settings file was given");
    },
  };
}
