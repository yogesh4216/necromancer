# LLM providers: Tasks

Requirements and design are approved (see the amendments in design.md section 16).
Boxes are ticked only after the task's verification step passes.

Baseline before any change: `npm test` = 21 files / 124 tests passing; synthesized
templates saved in `/tmp/baseline/cdk` for the before/after diff in T13.

## A. Core

- [ ] **T1. Types and errors** (`services/shared/src/llm/types.ts`): `LlmClient`, `LlmProvider`,
      `LlmInfo`, `LlmPrompt`, `LlmCompletion`, `RetryPolicy`, `LlmEvent`, `MAX_LLM_TOKENS = 4096`,
      `PROVIDER_NAMES`, and the error classes (`LlmConfigError`, `LlmRequestError`,
      `LlmBlockedError`, `LlmTruncatedError`, `LlmUnavailableError`, `LlmRateLimitError`,
      `LlmInvalidOutputError`). _R1_
- [ ] **T2. Pure helpers**: `json.ts` (`extractJson`, moved unchanged), `backoff.ts`
      (`computeDelayMs`, `parseRetryAfter`, `parseRetryDelay`, 60 s advertised-wait cap),
      `redact.ts` (`redactSecrets`, `truncate`). Tests incl. fast-check properties. _R5, R6, R7_
- [ ] **T3. Engine** (`engine.ts`, `EngineClient`): cap clamp, repair retry, retry loop,
      advertised `Retry-After`/`retryDelay` wait, rate-limit exhaustion message, events. Tests. _R5, R6_

## B. Providers

- [ ] **T4. `BedrockClient`** (`providers/bedrock.ts`): the existing request/response logic and
      `createDefaultInvokeModel` moved into a `BedrockClient implements LlmClient`; SDK imported
      dynamically. Move `bedrock.test.ts` next to it with only import/identifier edits. _R1, R8.6, R9_
- [ ] **T5. `GeminiClient`** (`providers/gemini.ts`) per design 7.2, with tests per design 13. _R3, R5, R6, R8_
- [ ] **T6. `OllamaClient`** (`providers/ollama.ts`) per design 7.3 incl. the `num_ctx` hard error,
      with tests. _R4, R8_
- [ ] **T7. Factory and barrel** (`factory.ts`, `index.ts`): `LLM_PROVIDER` selection, env parsing,
      default console event logger; tests incl. "gemini/ollama never load the AWS SDK". _R2_

## C. Wiring

- [ ] **T8. Migrate the pipeline and remove `bedrock.ts`**: `inspect` and `resurrect` (logic,
      handler, tests) use `LlmClient` from `createLlmClient()`; handlers return `llm: client.info`;
      delete `services/shared/src/bedrock.ts`; fix `services/shared/src/index.ts`. Verify nothing
      still imports it. _R1, R11_
- [ ] **T9. Soul Report records the models**: `llmInfoSchema` + optional `llm` in `report-schema.ts`;
      report logic and handler; state machine passes `inspectLlm`/`resurrectLlm`; tests. _R11_
- [ ] **T10. CDK**: `LLM_PROVIDER: 'bedrock'` in the pipeline environment; synth; diff against the
      baseline to prove only that variable and the two Report payload fields changed and the IAM
      statements are identical. _R2.3, R9_
- [ ] **T11. UI**: `llm` in `apps/web/lib/types.ts`; the Soul Report page shows
      "Resurrected with <provider> / <model>" (and "Inspected with ..." when different);
      build and re-run the axe audit. _R11.4_

## D. Secrets, tooling, docs

- [ ] **T12. Secrets and env files**: `.env.example` (variables, exact `--env-file` commands);
      leak test, repository key scan, `git check-ignore` test. _R7_
- [ ] **T13. tsx and live check**: `tsx` as a dev dependency, `npm run llm:check`,
      `scripts/llm-check.mts`; run it for real against local Ollama; confirm `--env-file` works
      through the npm script. _R10, design 10_
- [ ] **T14. Docs**: README "Run for free" (commands, privacy, model comparability, rate limits),
      `docs/KIRO_USAGE.md` update. _R10_

## E. Done when

- [ ] **T15. Final verification**: `npm test`, `npm run typecheck`, `cdk synth` + diff, web build +
      axe audit, repository scan; Bedrock support confirmed by the baseline diff. _R8.7_
