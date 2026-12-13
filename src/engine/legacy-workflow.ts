import { inlineModel, profileFor, type ModelProfile } from "./model-profile.js";

/**
 * Reads Workflow files written before Output fields (ADR 0011): `output: { type: json, schema }`, a `next` property
 * naming the Step to go to, and the `output-schema` Guard. What the fields can express is converted; the rest is
 * refused by name, never dropped. The file is rewritten only when the Designer saves a change.
 */
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** Keywords that say nothing a field would have to enforce. */
const IGNORED = ["$schema", "title", "additionalProperties"];

class Unsupported extends Error {}

function onlyKeys(schema: Obj, allowed: string[], where: string) {
  const extra = Object.keys(schema).find((k) => !allowed.includes(k) && !IGNORED.includes(k));
  if (extra) throw new Unsupported(`"${extra}" on ${where}`);
}

function fieldsOf(schema: Obj, inList: boolean): Obj[] {
  const properties = schema.properties ?? {};
  if (!isObj(properties)) throw new Unsupported(`"properties"`);
  const required = isStrings(schema.required) ? schema.required : [];
  return Object.entries(properties).map(([name, property]) => {
    const where = `property "${name}"`;
    if (!isObj(property)) throw new Unsupported(where);
    const field: Obj = {
      name,
      ...(typeof property.description === "string" ? { description: property.description } : {}),
      ...(required.includes(name) ? {} : { required: false }),
    };
    const allowed = ["type", "description"];
    if (property.enum !== undefined) {
      if (!isStrings(property.enum)) throw new Unsupported(`an "enum" that is not all text on ${where}`);
      onlyKeys(property, [...allowed, "enum"], where);
      return { ...field, type: "choice", options: property.enum };
    }
    if (property.type === "array" && !inList) {
      onlyKeys(property, [...allowed, "items"], where);
      const items = property.items;
      if (!isObj(items)) throw new Unsupported(`a list without "items" on ${where}`);
      if (items.type === "string") {
        onlyKeys(items, allowed, `the items of ${where}`);
        return { ...field, type: "list" };
      }
      if (items.type !== "object") throw new Unsupported(`the items of ${where}`);
      onlyKeys(items, ["type", "properties", "required", "description"], `the items of ${where}`);
      return { ...field, type: "list", fields: fieldsOf(items, true) };
    }
    const type = { string: "text", number: "number", integer: "number", boolean: "yes-no" }[String(property.type)];
    if (!type) throw new Unsupported(`type "${String(property.type)}" on ${where}`);
    onlyKeys(property, allowed, where);
    return { ...field, type };
  });
}

/** The Workflow document in today's shape. Anything that is not a legacy construct is passed through untouched. */
export function upgradeWorkflow(raw: unknown): { doc: unknown; problems: string[] } {
  if (!isObj(raw) || !Array.isArray(raw.steps)) return { doc: raw, problems: [] };
  const problems: string[] = [];
  let transitions = Array.isArray(raw.transitions) ? (raw.transitions as unknown[]) : undefined;

  const steps = raw.steps.map((step: unknown) => {
    if (!isObj(step) || !isObj(step.output) || typeof step.output.type !== "string") return step;
    const { output, ...rest } = step as Obj & { output: Obj };
    if (output.type === "text") return rest;
    if (output.type !== "json" || !isObj(output.schema)) return step;
    const targets = (transitions ?? []).flatMap((t) => (isObj(t) && t.from === step.id ? [String(t.to)] : []));
    try {
      onlyKeys(output.schema, ["type", "properties", "required", "description"], "the schema");
      if (output.schema.type !== undefined && output.schema.type !== "object")
        throw new Unsupported("a schema that is not an object");
      const properties = isObj(output.schema.properties) ? output.schema.properties : {};
      // `next` held the id of the chosen Step; the engine set its values, whatever the file said.
      const decides = targets.length > 1 && "next" in properties;
      const { next: _next, ...others } = properties;
      const fields = fieldsOf({ ...output.schema, properties: decides ? others : properties }, false);
      if (decides) {
        fields.push({ name: "next", type: "choice", options: targets });
        transitions = transitions!.map((t) => (isObj(t) && t.from === step.id ? { ...t, when: [t.to] } : t));
      }
      return { ...rest, output: { fields }, ...(decides ? { decidedBy: "next" } : {}) };
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      problems.push(
        `Step "${String(step.id)}": its JSON schema can't be turned into Output fields because of ${e.message}. ` +
          `Rewrite it as "output.fields" in the file.`,
      );
      return step;
    }
  });

  transitions = transitions?.map((t) => {
    if (!isObj(t) || !isObj(t.guard) || t.guard.type !== "output-schema") return t;
    const { guard: _guard, ...rest } = t;
    return rest;
  });
  return { doc: { ...raw, steps, ...(transitions ? { transitions } : {}) }, problems };
}

/**
 * Reads Steps that hold a Provider and model of their own, the form before Model Profiles (ADR 0014): each comes to
 * name the Model Profile of `profiles` for that pair, one being made and added to `profiles` when there is none.
 */
export function upgradeModels(raw: unknown, profiles: ModelProfile[]): unknown {
  if (!isObj(raw) || !Array.isArray(raw.steps)) return raw;
  const steps = raw.steps.map((step: unknown) => {
    const inline = isObj(step) ? inlineModel(step.model) : undefined;
    if (!inline) return step;
    return { ...(step as Obj), model: inline.model ? profileFor(profiles, inline, (p) => p).name : "" };
  });
  return { ...raw, steps };
}
