import { z } from "zod";

/** Providers billed through a subscription; their host runs the model loop (see host.ts). */
export const SUBSCRIPTION_PROVIDERS = ["claude-code", "copilot"] as const;
export type SubscriptionProvider = (typeof SUBSCRIPTION_PROVIDERS)[number];

export const PROVIDERS = ["anthropic", "openai", "azure-openai", "ollama", ...SUBSCRIPTION_PROVIDERS] as const;
export type Provider = (typeof PROVIDERS)[number];

export const isSubscription = (provider: string): provider is SubscriptionProvider =>
  (SUBSCRIPTION_PROVIDERS as readonly string[]).includes(provider);

export const RunInputSchema = z.object({
  name: z.string().min(1),
  type: z.enum(["string", "number", "boolean"]),
  description: z.string().optional(),
  required: z.boolean().default(true),
});

export const McpToolRefSchema = z.object({ server: z.string().min(1), tool: z.string().min(1) });

/**
 * Built-in file tools for a Step. Absent means no file tools; present means read and search.
 * Writing (write_file, edit_file) is an explicit grant. Paths are globs relative to the worktree root.
 */
export const FileAccessSchema = z.object({
  write: z.boolean().default(false),
  paths: z.array(z.string().min(1)).min(1).default(["**"]),
});

/** The types one item of a list can be made of: every type but `choices` and `list`. */
export const ITEM_FIELD_TYPES = ["text", "number", "yes-no", "choice"] as const;
export const FIELD_TYPES = [...ITEM_FIELD_TYPES, "choices", "list"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Names and options may be empty here, so a Workflow mid-edit still saves and loads; validation reports them. */
const fieldShape = {
  name: z.string(),
  /** What goes in the field, told to the model. */
  description: z.string().optional(),
  required: z.boolean().default(true),
  /** The values a `choice` allows, or a `choices` picks one or more of. */
  options: z.array(z.string()).optional(),
};

export const ItemFieldSchema = z.object({ ...fieldShape, type: z.enum(ITEM_FIELD_TYPES) });

export const OutputFieldSchema = z.object({
  ...fieldShape,
  type: z.enum(FIELD_TYPES),
  /** What each item of a `list` holds. Absent means each item is a text. */
  fields: z.array(ItemFieldSchema).optional(),
});

/** An Output with no fields is free text. */
export const OutputSchema = z.object({ fields: z.array(OutputFieldSchema).default([]) });

/** A Guard sits on a Transition. Operator approval: the Run pauses until the Operator approves the Step's Output. */
export const GuardSchema = z.discriminatedUnion("type", [z.object({ type: z.literal("operator-approval") })]);

export const TransitionSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  /**
   * The values of the source Step's deciding field that take this Transition. Read only when the Step has several
   * Transitions and a field decides between them.
   */
  when: z.array(z.string()).optional(),
  /**
   * The Output Fields of the source Step this Transition hands on; absent means all, empty means none. Read only when
   * the Step has several Transitions, and not between two Steps of one Context Bound (ADR 0021).
   */
  handsOn: z.array(z.string()).optional(),
  guard: GuardSchema.optional(),
});

/** The limits every Step gets when its Workflow doesn't say. */
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_MAX_TURNS = 25;

export const StepSchema = z.object({
  files: FileAccessSchema.optional(),
  /** Grants the shell tool: commands run in the Run's worktree. Absent means no shell. */
  shell: z.boolean().optional(),
  /** Offers the ask_operator tool: the Step may ask the Operator a question and wait for the answer. Absent means it can't ask. */
  questions: z.boolean().optional(),
  /** Gives the Step a Kept Context: each Visit continues from its earlier ones. Absent means each starts fresh. */
  keepsContext: z.boolean().optional(),
  id: z.string().min(1),
  /** May be empty in the file, so a Workflow mid-edit still loads; validation reports it and a Run won't start. */
  instruction: z.string(),
  /** The MCP tools this Step may call; nothing else is offered. */
  mcpTools: z.array(McpToolRefSchema).default([]),
  output: OutputSchema.default({ fields: [] }),
  /** The Output field whose value picks the Transitions, when several leave the Step. Absent means all are taken. */
  decidedBy: z.string().optional(),
  /** The name of a Model Profile. Empty until one is picked; validation reports it and a Run won't start. */
  model: z.string(),
  skills: z
    .object({
      /** Loaded into the Step's context before it begins. */
      required: z.array(z.string().min(1)).default([]),
      /** Listed to the model, which may load them on demand. */
      available: z.array(z.string().min(1)).default([]),
    })
    .default({ required: [], available: [] }),
});

/** Connected Steps that share one model context. The box a canvas draws around them is derived, never stored. */
export const ContextBoundSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  steps: z.array(z.string().min(1)),
  /** Gives the bound a Kept Context: entering it again from outside continues it. Absent means that starts afresh. */
  keepsContext: z.boolean().optional(),
});

/** The Workflow file's shape. Rules across Steps and Transitions live in validation.ts. */
export const WorkflowSchema = z.object({
  name: z.string().min(1),
  inputs: z.array(RunInputSchema).default([]),
  /** Where the editor canvas draws each Step, by Step id. Has no effect on Runs. */
  layout: z.record(z.string(), z.object({ x: z.number(), y: z.number() })).optional(),
  steps: z.array(StepSchema).min(1),
  transitions: z.array(TransitionSchema).default([]),
  /** Absent means every Step starts from its upstream Outputs alone. */
  contextBounds: z.array(ContextBoundSchema).optional(),
  /** How many times each Step may fail its checks in a row before the Run pauses for the Operator. */
  maxAttempts: z.number().int().min(1).default(DEFAULT_MAX_ATTEMPTS),
  /** How many Turns each Step may take to produce its Output before the Run fails, or `unlimited`. */
  maxTurns: z.union([z.number().int().min(1), z.literal("unlimited")]).default(DEFAULT_MAX_TURNS),
});

/** The ends of a Transition, which is how one is told apart from another. */
export type TransitionRef = { from: string; to: string };

export type ContextBound = z.infer<typeof ContextBoundSchema>;
export type Workflow = z.infer<typeof WorkflowSchema>;
export type RunInputDecl = z.infer<typeof RunInputSchema>;
export type Step = z.infer<typeof StepSchema>;
export type OutputField = z.infer<typeof OutputFieldSchema>;
export type ItemField = z.infer<typeof ItemFieldSchema>;

/** Whether the Operator is answering Operator Questions in a Run that says nothing about it. */
export const ANSWERING_BY_DEFAULT = true;
