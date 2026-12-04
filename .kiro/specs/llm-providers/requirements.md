# LLM providers: Requirements

Status: **requirements approved** (decisions recorded in section 5). Design: awaiting approval. Tasks: not written yet.

## 1. Goal

Make the LLM provider swappable so the ritual can run for free. Bedrock stays the
production default. Gemini (free tier, REST) and Ollama (local) become alternatives
selected by one environment variable. Nothing else about the pipeline changes:
same zod-validated JSON outputs, same 4096 output-token cap, same retry behaviour.

## 2. Scope

In scope
- `LlmClient` interface that replaces the Bedrock-specific one in `services/shared`.
- Three implementations: `bedrock` (existing code, behaviour unchanged), `gemini`, `ollama`.
- Provider selection by `LLM_PROVIDER`.
- Rate-limit (429) handling with backoff and a clear message.
- API-key hygiene: never logged, never committed, `.env.example`, ignore rules.
- Mocked-HTTP tests for each provider, plus a leak test for the key.
- Docs: README "run for free" section, privacy note for the Gemini free tier.

Out of scope
- A local end-to-end ritual runner (Inspect to Report with local storage, sandbox in a
  child process). Decided: this is a **separate follow-up spec**, written right after this one.
- Letting the *deployed* Lambdas call Gemini or Ollama. CDK keeps `bedrock`.
- Streaming, tool calling, embeddings, any provider other than the three above.

## 3. Verified external facts (checked 2026-12-04 against official docs)

| Fact | Source |
| --- | --- |
| Gemini REST host and method: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` | aistudio.google.com/api-reference/generate-content (ai.google.dev redirects here) |
| Request fields: `generationConfig.maxOutputTokens`, `generationConfig.responseMimeType` (`application/json` supported), `generationConfig.responseJsonSchema` | same reference page |
| API key header `x-goog-api-key` is used in Google's current REST examples. The generateContent reference example instead passes `?key=` in the URL. | aistudio.google.com/docs/text-generation, reference page |
| Free tier ("Free of charge" input and output, Standard) exists for `gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`. `gemini-4-carbon` is not free. | aistudio.google.com/docs/pricing |
| `gemini-3.8-flash`: 1,048,576 input and 65,536 output token limit; structured output supported; thinking levels low/medium/high (`minimal` returns an error) | aistudio.google.com/docs/models/gemini-3.8-flash |
| Gemini 3.6 and newer ignore `temperature`, `topP`, `topK` (and return deprecation headers) | reference page, text-generation guide |
| Rate limits are per project (not per key), measured in RPM, TPM and RPD; RPD resets at midnight Pacific; exceeding any returns `429 RESOURCE_EXHAUSTED`. Exact per-model free quotas are only shown in the AI Studio dashboard, not in the docs. | aistudio.google.com/docs/rate-limits |
| Free tier content is used to improve Google's products; paid tier is not | aistudio.google.com/docs/pricing |
| Ollama: `POST /api/generate` with `"stream": false` and `options.num_predict` (max tokens) | github.com/ollama/ollama docs/api.md |
| Local machine: Ollama 0.40.19 running on :11434 with `llama3.2`, `gemma4`, `gemma2:2b`, `gemma:2b` pulled | `ollama list` |

Not yet verified (the design phase must resolve these before any code is written)
- Whether `x-goog-api-key` is accepted by `generateContent` (docs show it on the newer endpoint).
- The `systemInstruction` field name and response shape on `generateContent`.
- Whether thinking tokens count against `maxOutputTokens` (risk: truncated JSON).
- Whether a 429 carries a `Retry-After` header or a `RetryInfo` body, and how a per-minute limit is told apart from a per-day one.
- Ollama: `format: "json"` behaviour and the system-prompt field for the chat vs generate endpoint.

Note: Google's docs now present a newer `/v1beta/interactions` endpoint (with an
`Api-Revision` header) as the default for text generation, while `generateContent`
is still listed as a current method. See Open decision 2.

## 4. Requirements

### R1. Provider-neutral interface
As a developer, I want pipeline code to depend on one `LlmClient` interface, so that
swapping providers never touches pipeline logic.

Acceptance criteria
1. `LlmClient` exposes `completeJson(schema, prompt, opts?)` with the same signature
   and generic typing the current `BedrockJsonClient` has.
2. `inspect` and `resurrect` (logic, handler and tests) depend on `LlmClient`, not on
   any Bedrock type.
3. Provider-specific code (Bedrock SDK, Gemini REST, Ollama REST) lives only inside its
   own provider module. Shared behaviour (JSON extraction, repair retry, token cap,
   backoff) is implemented once.
4. Error classes are provider-neutral (unavailable, invalid output, rate limit, config).
   Existing Bedrock error names keep working or are migrated with their tests.

### R2. Provider selection
As an operator, I want to choose the provider with `LLM_PROVIDER=bedrock|gemini|ollama`.

Acceptance criteria
1. When `LLM_PROVIDER` is unset the provider is `bedrock`.
2. Any other value fails fast at client creation with a message listing the three
   valid values. It never silently falls back.
3. CDK sets `LLM_PROVIDER=bedrock` explicitly on the Lambdas that call the model, and
   keeps `BEDROCK_MODEL_ID` and the existing IAM statements unchanged.
4. Creating a `gemini` or `ollama` client requires no AWS SDK import (the Bedrock SDK
   is loaded only when the provider is `bedrock`).

### R3. Gemini provider
Acceptance criteria
1. Uses plain `fetch` against the REST API. No new runtime dependency.
2. The key comes only from `GEMINI_API_KEY`. A missing or empty key fails at client
   creation with a message naming the variable (not its value).
3. The key is sent in the `x-goog-api-key` header, never in the URL, so it cannot end
   up in a logged URL. (Subject to the open verification in section 3.)
4. The model comes from `GEMINI_MODEL`. The default is `gemini-3.8-flash`. If it
   returns 429 or has no free quota for the key, the documented fallback is
   `GEMINI_MODEL=gemini-3.5-flash-lite` (a manual switch, not an automatic one).
5. Requests ask for JSON output (`responseMimeType: application/json`) and set
   `maxOutputTokens` to at most 4096. No sampling parameters are sent.
6. A prompt blocked by the safety system, a truncated reply (`MAX_TOKENS`) and an empty
   reply each produce a distinct, readable error, not a generic parse failure.

### R4. Ollama provider
Acceptance criteria
1. Talks to `http://localhost:11434` by default; `OLLAMA_BASE_URL` overrides it.
2. The model comes from `OLLAMA_MODEL`; the default is `gemma4:latest`. Ollama is a
   low-priority backup provider.
3. Non-streaming request; the output cap is sent as `options.num_predict` (at most 4096).
4. If the server is unreachable the error says Ollama is not running at that URL and
   suggests `ollama serve`. If the model is missing it suggests `ollama pull <model>`.
5. Needs no API key.

### R5. Shared behaviour preserved across providers
Acceptance criteria
1. Output is validated with the caller's zod schema; on invalid JSON or schema errors
   there is exactly one repair retry that feeds the validation errors back (as today).
2. The 4096 output-token cap is enforced in one place: a caller asking for more is
   clamped, for every provider.
3. Transient failures (HTTP 429, 5xx, network errors) are retried with exponential
   backoff; non-transient 4xx (bad key, bad request) are not retried and report the
   status and the provider's message.
4. Retry count, base delay and the sleep function are injectable so tests run instantly.

### R6. Rate limits (429)
Acceptance criteria
1. A 429 is retried with exponential backoff and jitter. If the response carries a
   `Retry-After` value it is honoured, up to a maximum single wait (default 60 s).
2. The total wait is bounded (a provider-specific retry count, at most 4 for Gemini and
   3 for Bedrock) so a Lambda or script never hangs.
3. After the retries are exhausted, a rate-limit error is thrown whose message names the
   provider and model, says how many attempts were made, and says what to do: wait, or
   if the free daily quota is the cause, that daily limits reset at midnight Pacific
   time, or switch `LLM_PROVIDER`.
4. The message never contains the API key or the full request body.

### R7. Secrets
Acceptance criteria
1. The API key is never written to logs, error messages, error `cause` chains, thrown
   response bodies or test snapshots. Provider errors are built from the status code
   and a sanitised message.
2. `.gitignore` ignores `.env` and `.env.*` but allows `.env.example`, and never
   ignores `.kiro` (already true; stays true and is tested).
3. `.env.example` is committed with every variable present, with empty or placeholder
   values only: `LLM_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `OLLAMA_BASE_URL`,
   `OLLAMA_MODEL` (the design adds `GEMINI_THINKING_LEVEL` and `OLLAMA_NUM_CTX`). It
   contains the exact command to load it with Node's built-in `--env-file` and `tsx`.
4. A test fails if any tracked text file contains a string shaped like a Google API key
   (`AIza` followed by 35 key characters).
5. A leak test runs every error path of the Gemini provider with a recognisable fake key
   and asserts the key appears in no error message, no cause and no console output.

### R8. Tests
Acceptance criteria
1. Each provider has tests with mocked HTTP (an injected `fetch`); no network access and
   no real key are needed to run `npm test`.
2. Per provider: success; invalid JSON then repaired; schema failure twice; 429 then
   success; 429 exhausted (message checked); 5xx retried; non-retryable 4xx not retried;
   the outgoing request carries the token cap and the expected headers and body shape.
3. Gemini only: key sent in header and absent from URL; blocked prompt; `MAX_TOKENS`.
4. Ollama only: connection refused; missing model.
5. Provider selection: default, each valid value, invalid value.
6. The existing Bedrock tests keep passing with only the minimal edits that renaming
   requires. Their assertions are not weakened.
7. `npm test` and `npm run typecheck` pass; `cdk synth` still passes and the synthesized
   Lambda IAM policies are unchanged apart from the new environment variable.

### R9. Production default and cost guardrails
Acceptance criteria
1. Deployed behaviour is unchanged: Bedrock, same model id, same IAM.
2. No new runtime dependency is added to any Lambda bundle.
3. The Bedrock path keeps its existing cost guardrails (token cap, retries).

### R10. Documentation
Acceptance criteria
1. README gets a "Run for free" section: how to copy `.env.example` to `.env`, get a
   Gemini key, start Ollama, set `LLM_PROVIDER`, and the exact `--env-file` commands
   (verified to work with `tsx`).
2. README and `docs/KIRO_USAGE.md` state the privacy trade-off: on the Gemini free tier
   Google may use submitted content to improve its products; the package source sent is
   public npm code, but do not send private code.
3. README states that different models produce different behavioural specs, so a
   "soul verified" result is only comparable within one model, and that small local
   models may fail the JSON validation more often.

### R11. Record which model produced a Soul Report
Acceptance criteria
1. Every `LlmClient` exposes `info` with the provider and the configured model id.
2. The Inspect and Resurrect steps return their client's `info`; the state machine passes
   both to the Report step.
3. The Soul Report JSON contains `llm.inspect` and `llm.resurrect`, each
   `{ provider, model }`. The field is optional in the schema so existing reports still
   validate, and always present on reports produced by the new code.
4. The Soul Report page shows the provider and model for finished (non-pending) reports.

## 5. Decisions (approved)

1. **Scope.** Provider layer only; CDK stays on Bedrock. The local end-to-end runner is a
   separate follow-up spec, written right after this one. It is not part of this spec.
2. **Gemini endpoint.** `generateContent` (`/v1beta/models/{model}:generateContent`).
3. **Default Gemini model.** `gemini-3.8-flash`. Before relying on it, confirm in AI Studio
   that it is on the free tier for your project and read its daily request limit (the
   limit is only shown in the logged-in dashboard, so it cannot be read by tooling here).
   If it returns 429 or has no free quota, set `GEMINI_MODEL=gemini-3.5-flash-lite`.
   The model used is recorded in each Soul Report (R11).
4. **Default Ollama model.** `gemma4:latest`; low priority.
5. **`.env` loading.** Node's built-in `--env-file`, no new dependency; exact commands go in
   `.env.example` and the README, and must work with `tsx`.
