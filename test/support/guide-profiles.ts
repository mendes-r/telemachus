/** A Workspace file with a Model Profile for each Provider, named after it, for asking the Guide through. */
const profile = (name: string, provider = name, model = "m") =>
  `  - { name: ${name}, provider: ${provider}, model: ${model} }`;

export const GUIDE_PROFILES: Record<string, string> = {
  ".telemachus/model-profiles.yaml": [
    "profiles:",
    ...["anthropic", "openai", "ollama", "claude-code", "copilot"].map((p) => profile(p)),
    profile("claude-code-sub", "claude-code", "sub-model"),
    profile("copilot-sub", "copilot", "sub-model"),
    "",
  ].join("\n"),
};
