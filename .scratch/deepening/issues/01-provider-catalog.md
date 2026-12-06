# 01: One Provider catalog module, and one host status call

**What to build:** Today, facts about **Providers** are spread over:
- `workflow-schema.ts` (the list and the kind);
- `providers.ts` (required keys, `createChatModel`);
- `api-models.ts` (model listers);
- `index.ts:321-372` (labels, "usable", the caches, `hostFor` at :437);
- `validation.ts:150-166`;
- `runs.ts:294-305` (`preflight`);
- `interpreter.ts:602` (cost).

Move all of it into `src/engine/provider-catalog.ts`. Inside, it holds one entry per **Provider**: its kind, label, required keys, how it lists models, and how a **Step** reaches it. That table is an internal seam. Callers see only:
- `list({ fresh? })`: every supported **Provider** with its kind, label, usable or why not, models, and models problem. It replaces `providers()`, and the TTL cache and `fresh` bypass move here.
- `usability(provider)`: one answer for both kinds, with the reason to show.
- `adapterFor(spec)`: what `hostFor` does today.
- `costOf(spec, usage)`: usage turned into cost per unit (USD from pricing, an estimated USD, or credits). It replaces the `isSubscription` check at `interpreter.ts:602`.

`PROVIDERS` and `isSubscription` stay in the schema only for the zod enum.

**Host status.** `HostAdapter.signInProblem?()` and `listModels?()` become one `status(): Promise<{ problem?: string; models: HostModel[] }>`, which the catalog caches. Claude Code's `probe` then runs once per refresh instead of twice. The catalog owns the one timeout and the one wording for "couldn't check". See [ADR 0008](../../../docs/adr/0008-host-adapters-map-sdk-events-the-engine-decides.md).

**One rule for "usable".** Validation's `unavailable-provider` and `provider-signed-out` rules, and the missing key that today surfaces only at `startRun`, merge into one rule, `provider-unusable`, whose message is the catalog's reason. A Workflow whose **API Provider** has no key then shows as invalid in the list and the editor, just as a signed-out **Subscription Provider** does. `startRun` still re-checks through the catalog and still throws `EngineError("missing-key")` → 400, so the server contract is unchanged.

**Unchanged:** the `openEngine` option names (`chatModelFactory`, `hosts`, `fetch`, `modelListTimeoutMs`), which about 40 test files, `cli.ts`, `demo/server.ts` and `e2e/server.ts` pass. The catalog is built inside `openEngine`. No glossary change.

**Blocked by:** `feat/provider-model-picker` merged to `main`. Work on `refactor/deepen-engine` from `main`.

**Status:** resolved

- [x] Facts about **Providers** live only in `provider-catalog.ts`. Outside it and the schema, `isSubscription`, `missingEnv` and `REQUIRED_ENV` are not used, and adding a **Provider** means adding one entry.
- [x] `HostAdapter` has `status()` and no `signInProblem` or `listModels`. A refresh with Claude Code configured starts its probe once, shown with the fake SDK.
- [x] Validation reports `provider-unusable` for a missing key and for a signed-out or unavailable **Subscription Provider**, with the catalog's reason. The old rule codes are gone, and the UI handles the new one.
- [x] A missing key for an **Eval**'s **Provider** names that **Eval** and its **Provider**, not the **Step**'s own **Provider**. This fixes `runs.ts:300`.
- [x] `test/engine/provider-catalog.test.ts` covers usability, model lists, the cache and `fresh`, status failures and timeouts, and `costOf` for each unit, through the catalog interface with a fake `fetch`, a plain `env` and `FakeHost`. `providers-api.test.ts` keeps only the HTTP-shape cases.
- [x] README and `docs/subscription-providers.md` checked; updated if anything they describe changed.
- [x] `npm run check` and `npm run test:e2e` pass.
