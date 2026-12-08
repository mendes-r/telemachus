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

export const OutputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text") }),
  z.object({ type: z.literal("json"), schema: z.record(z.string(), z.unknown()) }),
]);

export const ModelRefSchema = z.object({
  provider: z.enum(PROVIDERS).default("anthropic"),
  name: z.string().min(1),
});

/** A scoring declared by a Step. It runs after the Step completes and never decides routing. */
export const EvalSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string().min(1),
    type: z.literal("judge"),
    /** What the judge model is asked to grade the Step's Output against. */
    rubric: z.string().min(1),
    model: ModelRefSchema,
  }),
]);

/**
 * A Guard sits on a Transition. Output schema: the source Step's Output must validate against the schema it declares.
 * Operator approval: the Run pauses until the Operator approves the Step's Output, or rejects it with a comment.
 */
export const GuardSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("output-schema") }),
  z.object({ type: z.literal("operator-approval") }),
]);

export const TransitionSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  guard: GuardSchema.optional(),
});

/** How many Turns a Step may take to produce its Output when its Workflow doesn't say. */
export const DEFAULT_MAX_TURNS = 25;

export const StepSchema = z.object({
  files: FileAccessSchema.optional(),
  /** Grants the shell tool: commands run in the Run's worktree. Absent means no shell. */
  shell: z.boolean().optional(),
  /** Offers the ask_operator tool: the Step may ask the Operator a question and wait for the answer. Absent means it can't ask. */
  questions: z.boolean().optional(),
  id: z.string().min(1),
  /** May be empty in the file, so a Workflow mid-edit still loads; validation reports it and a Run won't start. */
  instruction: z.string(),
  /** The MCP tools this Step may call; nothing else is offered. */
  mcpTools: z.array(McpToolRefSchema).default([]),
  /** Earlier Steps' Outputs this Step explicitly asks for, by Step id. */
  reads: z.array(z.string()).default([]),
  output: OutputSchema.default({ type: "text" }),
  evals: z.array(EvalSchema).default([]),
  /** How many times the Step may run before a failed Guard exhausts it. */
  maxAttempts: z.number().int().min(1).default(3),
  /** How many Turns the Step may take to produce its Output before the Run fails, or `unlimited`. */
  maxTurns: z.union([z.number().int().min(1), z.literal("unlimited")]).default(DEFAULT_MAX_TURNS),
  /** What happens when attempts run out: the Run fails, or pauses for the Operator. */
  onExhausted: z.enum(["fail", "pause"]).default("fail"),
  model: z.object({
    provider: z.enum(PROVIDERS).default("anthropic"),
    name: z.string().min(1),
  }),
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
});

/** The ends of a Transition, which is how one is told apart from another. */
export type TransitionRef = { from: string; to: string };

export type ContextBound = z.infer<typeof ContextBoundSchema>;
export type Workflow = z.infer<typeof WorkflowSchema>;
export type RunInputDecl = z.infer<typeof RunInputSchema>;
export type Eval = z.infer<typeof EvalSchema>;
export type Step = z.infer<typeof StepSchema>;

/** Whether the Operator is answering Operator Questions in a Run that says nothing about it. */
export const ANSWERING_BY_DEFAULT = true;
