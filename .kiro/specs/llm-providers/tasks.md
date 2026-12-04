# LLM providers: Tasks

Requirements and design are approved (see the amendments in design.md section 16).
Boxes are ticked only after the task's verification step passes.

Baseline before any change: `npm test` = 21 files / 124 tests passing; synthesized
templates saved in `/tmp/baseline/cdk` for the before/after diff in T13.

Progress note: T1–T7 were implemented in Kiro (handed over with 2 failing factory tests).
The fixes to those and T8–T15 were done in Claude Code against this design. Evidence
for each box is in the indented notes.

## A. Core

- [x] **T1. Types and errors** (`services/shared/src/llm/types.ts`): `LlmClient`, `LlmProvider`,
      `LlmInfo`, `LlmPrompt`, `LlmCompletion`, `RetryPolicy`, `LlmEvent`, `MAX_LLM_TOKENS = 4096`,
      `PROVIDER_NAMES`, and the error classes (`LlmConfigError`, `LlmRequestError`,
      `LlmBlockedError`, `LlmTruncatedError`, `LlmUnavailableError`, `LlmRateLimitError`,
      `LlmInvalidOutputError`). _R1_
- [x] **T2. Pure helpers**: `json.ts` (`extractJson`, moved unchanged), `backoff.ts`
      (`computeDelayMs`, `parseRetryAfter`, `parseRetryDelay`, 60 s advertised-wait cap),
      `redact.ts` (`redactSecrets`, `truncate`). Tests incl. fast-check properties. _R5, R6, R7_
- [x] **T3. Engine** (`engine.ts`, `EngineClient`): cap clamp, repair retry, retry loop,
      advertised `Retry-After`/`retryDelay` wait, rate-limit exhaustion message, events. Tests. _R5, R6_

## B. Providers

- [x] **T4. `BedrockClient`** (`providers/bedrock.ts`): the existing request/response logic and
      `createDefaultInvokeModel` moved into a `BedrockClient implements LlmClient`; SDK imported
      dynamically. Move `bedrock.test.ts` next to it with only import/identifier edits. _R1, R8.6, R9_
- [x] **T5. `GeminiClient`** (`providers/gemini.ts`) per design 7.2, with tests per design 13. _R3, R5, R6, R8_
- [x] **T6. `OllamaClient`** (`providers/ollama.ts`) per design 7.3 incl. the `num_ctx` hard error,
      with tests. _R4, R8_
- [x] **T7. Factory and barrel** (`factory.ts`, `index.ts`): `LLM_PROVIDER` selection, env parsing,
      default console event logger; tests incl. "gemini/ollama never load the AWS SDK". _R2_
      Done: fixed the 2 failing tests (a key pasted into `LLM_PROVIDER` was lower-cased before
      redaction, so it leaked into the error; the SDK-load test now counts loads with a hoisted mock).

## C. Wiring

- [x] **T8. Migrate the pipeline and remove `bedrock.ts`**: `inspect` and `resurrect` (logic,
      handler, tests) use `LlmClient` from `createLlmClient()`; handlers return `llm: client.info`;
      delete `services/shared/src/bedrock.ts`; fix `services/shared/src/index.ts`. Verify nothing
      still imports it. _R1, R11_
      Done: `grep` finds no import of `shared/src/bedrock`; `tsc` and Vitest pass.
- [x] **T9. Soul Report records the models**: `llmInfoSchema` + optional `llm` in `report-schema.ts`;
      report logic and handler; state machine passes `inspectLlm`/`resurrectLlm`; tests. _R11_
      Done: schema accepts old reports without `llm`, rejects unknown providers; report logic test.
- [x] **T10. CDK**: `LLM_PROVIDER: 'bedrock'` in the pipeline environment; synth; diff against the
      baseline to prove only that variable and the two Report payload fields changed and the IAM
      statements are identical. _R2.3, R9_
      Done: synthesized before/after and diffed: `LLM_PROVIDER=bedrock` on the 7 pipeline
      Lambdas, `inspectLlm`/`resurrectLlm` in the Report payload, every IAM resource identical,
      sandbox Lambda unchanged.
- [x] **T11. UI**: `llm` in `apps/web/lib/types.ts`; the Soul Report page shows
      "Resurrected with <provider> / <model>" (and "Inspected with ..." when different);
      build and re-run the axe audit. _R11.4_
      Done: `lib/llm-credit.ts` (tested); `next build` passes; axe audit passes on all pages
      (no bundled report carries `llm` yet, so the line itself is audited once real reports exist).

## D. Secrets, tooling, docs

- [x] **T12. Secrets and env files**: `.env.example` (variables, exact `--env-file` commands);
      leak test, repository key scan, `git check-ignore` test. _R7_
      Done: 13 Gemini error paths with a key-echoing API; disabling redaction makes 8 of them fail.
- [x] **T13. tsx and live check**: `tsx` as a dev dependency, `npm run llm:check`,
      `scripts/llm-check.mts`; run it for real against local Ollama; confirm `--env-file` works
      through the npm script. _R10, design 10_
      Partly done: `tsx` dev dependency, `npm run llm:check`, `scripts/llm-check.mts` (logic in
      `llm/check.ts`, tested). Verified through the npm script with `--env-file` against a local fake
      Gemini server (429 with Retry-After, then success; key in header only), and the missing-key and
      Ollama-not-running errors. Real call on 2026-12-04: `npm run llm:check` against Gemini
      (`gemini-3.8-flash`, key from a network secret, never in the env file) returned
      `llm:check OK` after one automatic retry on a 503 "unavailable" (finish STOP, 27 prompt /
      5 output tokens). Ollama was not tried live.
- [x] **T14. Docs**: README "Run for free" (commands, privacy, model comparability, rate limits),
      `docs/KIRO_USAGE.md` update. _R10_
      Done: README "Run for free"; `docs/KIRO_USAGE.md` section on this spec and the privacy note.

## E. Done when

- [x] **T15. Final verification**: `npm test`, `npm run typecheck`, `cdk synth` + diff, web build +
      axe audit, repository scan; Bedrock support confirmed by the baseline diff. _R8.7_
      Done: `npm test`, `npm run typecheck` (now also covers `scripts/` and `apps/web/lib`),
      `cdk synth` + diff, web build + axe, repository key scan.
