# LLM providers: Design

Status: **approved**, with the amendments in section 16. Tasks: `tasks.md`.
Requirements: `requirements.md` (approved). This document says *how*; it contains no code
changes yet.

## 1. Summary

Split the current `bedrock.ts` into three layers:

1. **Engine** (provider-neutral, written once): token cap, JSON extraction, one repair
   retry, retry/backoff loop, rate-limit message, secret redaction, event log.
2. **Providers** (one small module each): build the HTTP/SDK request, read the reply,
   classify failures. `bedrock` (existing logic moved, behaviour unchanged), `gemini`,
   `ollama`.
3. **Factory**: `createLlmClient()` reads `LLM_PROVIDER` and returns an `LlmClient`.

Pipeline code (`inspect`, `resurrect`) sees only `LlmClient`. The Soul Report records
`{provider, model}` for each LLM step.

## 2. What was verified, and how (2026-12-04)

| Fact | Evidence |
| --- | --- |
| `POST /v1beta/models/{model}:generateContent`; fields `systemInstruction` (a `Content`, text only), `contents`, `generationConfig.{maxOutputTokens, responseMimeType, thinkingConfig.thinkingLevel}` | Google API reference (aistudio.google.com/api-reference/generate-content/generate-content) |
| `thinkingLevel` values `MINIMAL/LOW/MEDIUM/HIGH/XHIGH`; Gemini 3+ only, an error on older models; `gemini-3.8-flash` rejects `minimal` | same reference; model page |
| Response: `candidates[].content.parts[].text`, `candidates[].finishReason` (`STOP`, `MAX_TOKENS`, `SAFETY`, `RECITATION`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `SPII`, ...), `promptFeedback.blockReason`, `usageMetadata.{promptTokenCount, candidatesTokenCount, thoughtsTokenCount}`, `modelVersion` | API reference |
| Retry guidance: back off with jitter on 429, 408 and 5xx; never retry 400, 402, 403; set a retry cap. Google's Python SDK defaults: 4 retries, ~1 s initial, 60 s max | aistudio.google.com/docs/troubleshooting |
| Free tier ("Free of charge", Standard) for `gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite` | aistudio.google.com/docs/pricing |
| Rate limits are per project; RPM, TPM, RPD; RPD resets midnight Pacific | aistudio.google.com/docs/rate-limits |
| Ollama `/api/chat`: `messages` with a `system` role, `stream:false`, `format:"json"`, `options.num_predict`; reply `message.content` and `done_reason` (`stop` or `length`) | Ollama docs, **and tested against the local Ollama 0.40.19 with llama3.2** (a 5-token cap returned `done_reason: "length"` with truncated JSON) |
| Ollama missing model: HTTP 404 `{"error":"model '...' not found"}` | tested locally |
| Node `fetch` to a closed port throws `TypeError: fetch failed` whose `cause` is an `AggregateError` with `code: 'ECONNREFUSED'`; DNS failure has `cause.code: 'ENOTFOUND'` | tested on Node 22.23 |
| `node --env-file=F` works, also through `npx tsx --env-file=F script.mts`. A variable already set in the shell **wins** over the file. A missing file is a hard error. An empty value arrives as `""`. | tested with Node 22.23 and tsx |

**Still unverified, and how each is closed** (a key is required, and none is in this repo):

| Open item | Plan |
| --- | --- |
| `x-goog-api-key` header accepted by `generateContent` (Google's docs show it on the newer endpoint, and `?key=` in the generateContent examples) | Design uses the header. `scripts/llm-check.mts` (section 10) makes one live call; if the header is rejected, the fallback is `?key=` with the URL kept out of every log and error message. We do not switch silently. |
| Whether thinking tokens count against `maxOutputTokens` | Default `thinkingLevel: LOW`; `MAX_TOKENS` is a distinct, explained error; the check script prints `thoughtsTokenCount` and `finishReason` so the answer is observed, not assumed. |
| 429 body shape and `Retry-After` | Honour `Retry-After` if present, else backoff. The error body is parsed defensively (`error.status`, `error.message`); unknown shapes fall back to the HTTP status line. |
| Free-tier **daily request limit** of `gemini-3.8-flash` and whether your project has quota | Needs the logged-in AI Studio dashboard (https://aistudio.google.com/rate-limit; the page redirects to a Google sign-in, so tooling cannot read it). Steps in section 10. |

## 3. Module layout

```
services/shared/src/llm/
  types.ts        LlmClient, LlmPrompt, LlmInfo, LlmProvider, error classes, MAX_LLM_TOKENS
  engine.ts       createLlmClient-from-provider: cap, repair, retry loop, events
  json.ts         extractJson (moved unchanged from bedrock.ts)
  backoff.ts      computeDelayMs, parseRetryAfter (pure)
  redact.ts       redactSecrets (pure)
  factory.ts      createLlmClient(options) - reads LLM_PROVIDER
  providers/
    bedrock.ts    existing request/response logic + createDefaultInvokeModel
    gemini.ts     REST client
    ollama.ts     REST client
  index.ts
  *.test.ts       next to each module
```

`services/shared/src/bedrock.ts` is **removed** (no compatibility shim). Its exports move:
`extractJson` to `llm/json.ts`, `createBedrockJsonClient` and `createDefaultInvokeModel` to
`llm/providers/bedrock.ts`, `MAX_BEDROCK_TOKENS` becomes `MAX_LLM_TOKENS`. `bedrock.test.ts`
moves next to its module; per R8.6 only its import paths and renamed identifiers change.

Call sites to update (there are two): `inspect/logic.ts` + `handler.ts` and
`resurrect/logic.ts` + `handler.ts`. The dependency field `bedrock: BedrockJsonClient`
becomes `llm: LlmClient`.

## 4. Interfaces

```ts
export type ProviderName = 'bedrock' | 'gemini' | 'ollama';
export interface LlmInfo { provider: ProviderName; model: string }
export interface LlmPrompt { system: string; user: string }

export interface LlmClient {
  readonly info: LlmInfo;
  completeJson<T>(
    schema: ZodType<T, ZodTypeDef, unknown>,
    prompt: LlmPrompt,
    opts?: { maxTokens?: number },
  ): Promise<T>;
}

/** What a provider implements. It never retries, validates JSON, or enforces the cap. */
export interface LlmProvider {
  readonly info: LlmInfo;
  readonly retry: RetryPolicy;                    // provider defaults (section 6)
  complete(req: { system: string; user: string; maxTokens: number }): Promise<LlmCompletion>;
  /** Extra advice appended to a rate-limit error (e.g. how to switch model). */
  rateLimitHelp?(): string;
}
export interface LlmCompletion { text: string; finishReason?: string; usage?: LlmUsage }
export interface LlmUsage { promptTokens?: number; outputTokens?: number; thoughtsTokens?: number }
export interface RetryPolicy { retries: number; baseMs: number; maxWaitMs: number; jitter: boolean }
```

`completeJson` has the same signature as today's `BedrockJsonClient`, so the call sites change
by one identifier. `MAX_LLM_TOKENS = 4096` is applied in the engine
(`Math.min(opts.maxTokens ?? 4096, 4096)`), so no provider can exceed it (R5.2).

### Errors (all extend `LlmError { provider, model }`)

| Class | Meaning | Retried by engine |
| --- | --- | --- |
| `LlmConfigError` | unknown `LLM_PROVIDER`, missing `GEMINI_API_KEY`, bad model id, prompt larger than `OLLAMA_NUM_CTX` | no |
| `LlmRateLimitError` | HTTP 429 / Bedrock throttling; carries `attempts`, `retryAfterMs?` | yes, until exhausted |
| `LlmUnavailableError` | 408, 5xx, timeouts, network errors; (Ollama refused connection: not retried) | yes (flag `retryable`) |
| `LlmRequestError` | non-transient 4xx (bad key, bad model, bad request); carries `status` | no |
| `LlmBlockedError` | prompt or reply blocked by safety (`blockReason` / `finishReason`) | no |
| `LlmTruncatedError` | `MAX_TOKENS` (Gemini) or `done_reason: length` (Ollama) | no |
| `LlmInvalidOutputError` | not JSON or fails the zod schema after the repair retry | n/a (repair is separate) |

Existing names map: `BedrockUnavailableError` becomes `LlmUnavailableError`;
`BedrockInvalidOutputError` becomes `LlmInvalidOutputError` (message text
`... failed validation: ...` is preserved because tests and logs match on it).

## 5. Engine behaviour

```
completeJson(schema, prompt, opts):
  cap = min(opts.maxTokens ?? 4096, 4096)
  for attempt in 0..1:                        # 1 original + 1 repair, as today
    text = withRetries(() => provider.complete({system, user(+repair text), maxTokens: cap}))
    json = extractJson(text); parse; schema.safeParse
    ok -> return data;   else remember validation errors, loop with repair prompt
  throw LlmInvalidOutputError
```

`withRetries`: calls `provider.complete`; on an error with `retryable` it waits
`delay` and tries again, up to `policy.retries` times (so `retries: 2` means 3 calls,
exactly as the current Bedrock test asserts). The repair text is the current wording
(`Your previous reply was invalid. Validation errors: ...`), unchanged.

Truncation (`LlmTruncatedError`) is **not** sent to repair: the same prompt would truncate
again. It surfaces immediately with advice.

Events (optional `onEvent`, no-op by default): `attempt`, `retry {reason, status, waitMs}`,
`repair`, `response {ms, usage, finishReason}`. Events never carry request or response
bodies. `createLlmClient` wires a console logger for them (provider, model, status,
wait time), which is also how a user sees "rate limited, waiting 8 s" while a script runs.

## 6. Retry, backoff and rate limits

Delay for retry number `n` (0-based): `min(maxWaitMs, baseMs * 2^n)`. With `jitter: true`
the wait is "equal jitter": `d/2 + random() * d/2` (random injectable, so tests are
exact). If the response has `Retry-After` (seconds or an HTTP date), that value is used
instead of the computed delay. If it is larger than `maxWaitMs`, the engine stops at once
and reports the advertised wait instead of sleeping or hammering the API.

| Provider | retries | baseMs | maxWaitMs | jitter | Worst-case total wait |
| --- | --- | --- | --- | --- | --- |
| bedrock (unchanged) | 3 | 500 | 8 000 | no | 3.5 s |
| gemini | 4 | 2 000 | 60 000 | yes | about 30 s |
| ollama | 2 | 1 000 | 10 000 | no | 3 s (only 5xx; refused connections are not retried) |

Gemini's free per-minute limits can need up to a minute to clear, so its schedule is
longer than Bedrock's. It is still bounded, and it is the default for local runs.
(This is slightly more than the "3 retries" in the first draft of R6.2; the requirement
has been amended to "at most 4 for Gemini".)

Exhaustion message (R6.3), built by the engine plus `rateLimitHelp()`:

```
gemini rate limit (HTTP 429 RESOURCE_EXHAUSTED) for model gemini-3.8-flash after 5 attempts.
Free-tier quotas are per project and per model; daily limits reset at midnight Pacific time.
Try again later, switch model with GEMINI_MODEL=gemini-3.5-flash-lite, or use
LLM_PROVIDER=ollama.
```

The status text and message come from the API but pass through `redactSecrets` and a
200-character limit.

## 7. Providers

### 7.1 bedrock
Existing code, moved. `createBedrockJsonClient({invokeModel, retries, backoffMs, sleep,
maxTokens})` keeps its signature so the existing tests apply unchanged; internally it
builds the provider plus engine. SDK errors named `ThrottlingException`,
`ServiceUnavailableException`, `ModelStreamErrorException`, `TooManyRequestsException`
become retryable `LlmRateLimitError` / `LlmUnavailableError` whose message embeds the
original message (the test `rejects.toThrow('throttled')` still matches).
`@aws-sdk/client-bedrock-runtime` is imported dynamically, only when this provider is used.

### 7.2 gemini
- URL: `${GEMINI_BASE_URL ?? 'https://generativelanguage.googleapis.com'}/v1beta/models/${model}:generateContent`.
  `model` must match `^[A-Za-z0-9._-]+$`, else `LlmConfigError` (no path injection).
- Headers: `content-type: application/json`, `x-goog-api-key: <key>`. The key is never put in the URL.
- Body:
  ```json
  { "systemInstruction": { "parts": [{ "text": "<system>" }] },
    "contents": [{ "role": "user", "parts": [{ "text": "<user>" }] }],
    "generationConfig": { "maxOutputTokens": 4096,
                          "responseMimeType": "application/json",
                          "thinkingConfig": { "thinkingLevel": "LOW" } } }
  ```
  No `temperature`, `topP` or `topK` (ignored on 3.6+ and they raise deprecation warnings).
  `GEMINI_THINKING_LEVEL` (`minimal|low|medium|high|xhigh|none`, default `low`) controls
  `thinkingConfig`; `none` omits it, for models that reject it.
- Timeout: `AbortSignal.timeout(120_000)`; a timeout is a retryable `LlmUnavailableError`.
- Reply handling, in this order:
  1. non-2xx: 429 -> `LlmRateLimitError`; 408 and 5xx -> retryable `LlmUnavailableError`;
     400/401/403/404 and other 4xx -> `LlmRequestError` with a hint
     (key problems: "check GEMINI_API_KEY"; 404: "check GEMINI_MODEL; model names rotate").
  2. `promptFeedback.blockReason` with no candidates -> `LlmBlockedError`.
  3. `finishReason`: `STOP` ok; `MAX_TOKENS` -> `LlmTruncatedError` (message includes
     `thoughtsTokenCount` if present); `SAFETY`/`RECITATION`/`BLOCKLIST`/`PROHIBITED_CONTENT`/`SPII`
     -> `LlmBlockedError`; any other value -> `LlmRequestError("unexpected finish reason X")`.
  4. text = concatenation of `parts[].text` where `thought !== true`.
- `rateLimitHelp()` returns the model-switch and midnight-Pacific advice shown above.
- Default model `gemini-3.8-flash`. The fallback (`gemini-3.5-flash-lite`) is **manual**:
  one environment variable, named in the error message. There is no automatic fallback,
  because silently changing models would mix models inside one Soul Report.

### 7.3 ollama
- `POST ${OLLAMA_BASE_URL ?? 'http://localhost:11434'}/api/chat`.
- Body: `{ model, stream:false, format:"json", messages:[{role:'system'},{role:'user'}],
  options:{ num_predict: cap, num_ctx: OLLAMA_NUM_CTX } }`. `format:"json"` guarantees
  well-formed JSON; our prompts already say "reply with JSON only".
- **Context window guard.** Ollama truncates prompts that exceed `num_ctx` silently, which
  would feed the model half the package and produce a confident, wrong spec. The provider
  sets `num_ctx` explicitly (default `OLLAMA_NUM_CTX=32768`) and estimates the prompt as
  `chars / 3` tokens. If `estimate + maxTokens > num_ctx` it throws `LlmConfigError`
  naming the numbers and the two fixes (raise `OLLAMA_NUM_CTX`, or use a hosted provider).
  This is a conservative estimate, not a tokenizer.
- Replies: HTTP 404 -> `LlmRequestError` "model not found, run `ollama pull <model>`";
  `done_reason: "length"` -> `LlmTruncatedError`; 5xx -> retryable.
- Connection refused: walk `err.cause` and `err.cause.errors[]` for `code === 'ECONNREFUSED'`
  (shape verified above) -> non-retryable `LlmUnavailableError`: "Ollama is not reachable at
  <url>. Start it with `ollama serve`." Other network failures are retryable.
- Timeout `OLLAMA_TIMEOUT_MS` (default 300 000): local models can be slow.
- No API key.

## 8. Selection and configuration

`createLlmClient({ env = process.env, fetchFn = fetch, sleep, random, onEvent })` (async).

| Variable | Used by | Default | Notes |
| --- | --- | --- | --- |
| `LLM_PROVIDER` | factory | `bedrock` | trimmed and lower-cased; anything else is `LlmConfigError` listing the three values |
| `BEDROCK_MODEL_ID`, `AWS_REGION` | bedrock | as today | unchanged |
| `GEMINI_API_KEY` | gemini | none, required | empty counts as missing; checked when the client is created |
| `GEMINI_MODEL` | gemini | `gemini-3.8-flash` | fallback `gemini-3.5-flash-lite` |
| `GEMINI_THINKING_LEVEL` | gemini | `low` | see 7.2 |
| `GEMINI_BASE_URL` | gemini | Google's host | for tests and proxies |
| `OLLAMA_BASE_URL` | ollama | `http://localhost:11434` | |
| `OLLAMA_MODEL` | ollama | `gemma4:latest` | low priority backup |
| `OLLAMA_NUM_CTX` | ollama | `32768` | |
| `OLLAMA_TIMEOUT_MS` | ollama | `300000` | |

Because the factory takes `env` as a parameter, tests never touch `process.env`.

**Loading `.env`** uses Node's built-in loader, no dependency:

```
npx tsx --env-file=.env scripts/llm-check.mts          # TypeScript scripts (tested)
node --env-file=.env some-script.js                    # plain Node (tested)
```

Rules documented in `.env.example` and the README: needs Node 20.6 or newer (the repo
requires 20+); the file must exist (a missing file is an error: `cp .env.example .env`);
**a variable already exported in your shell overrides the file** (tested), so
`unset LLM_PROVIDER` if the file seems ignored. Vitest does not load `.env`: tests pass
`env` explicitly.

`tsx` becomes a declared dev dependency (today it is only run through `npx`), with npm
scripts such as `"llm:check": "tsx --env-file=.env scripts/llm-check.mts"`. It is not
bundled into any Lambda.

## 9. Secrets

- `redactSecrets(text, secrets)` replaces every occurrence of each given secret and
  anything shaped like a Google key (`AIza` plus 35 characters) with `[REDACTED]`.
  The Gemini provider passes it its key; every error message built from API text goes
  through it first.
- Errors never carry a raw `cause`, response body or request. For network failures the
  provider keeps only the error `code` (string) from the cause chain.
- Event logs contain provider, model, status code, attempt number, wait time. Nothing else.
- The key exists only in the provider's closure and the request header.
- `.gitignore` already has `.env`, `.env.*`, `!.env.example`, and no `.kiro` rule; a test
  asserts this with `git check-ignore`.
- `.env.example` is committed with empty or non-secret values. A repository test fails if
  any tracked text file contains `AIza` followed by 35 key characters; the test builds its
  fake keys by string concatenation so the test file itself never matches.

## 10. Free-tier readiness check (Decision 3)

`scripts/llm-check.mts` (run with `npx tsx --env-file=.env scripts/llm-check.mts`): creates
a client from the environment, sends one tiny JSON request (`{"ok": true}` schema), and
prints provider, model, latency, `finishReason`, and for Gemini the
`promptTokens/outputTokens/thoughtsTokens`. Exit codes: 0 ok; 2 rate limited or no quota
(prints the clear message); 1 other failure (config, key, model name, network). It never
prints the key. This settles, with a real call, the open items from section 2 (header
accepted, thinking tokens vs cap, 429 behaviour) and confirms the model is callable on
your free key.

What only you can do (AI Studio needs your Google login):
1. Open https://aistudio.google.com/rate-limit, pick your project, and note for
   `gemini-3.8-flash` the requests-per-minute, tokens-per-minute and **requests-per-day**.
2. Compare with the ritual's footprint: Inspect and Resurrect are 2 calls, and each can
   add 1 repair call, so **2 to 4 requests per package**, each carrying up to ~40k input
   tokens for a package at the size limit (about 1-10k for the small demo packages). If
   the daily limit is below about 20 requests, expect 5 or fewer packages per day.
3. If `gemini-3.8-flash` shows no free quota, set `GEMINI_MODEL=gemini-3.5-flash-lite`.

## 11. Soul Report records the model (R11)

```
Inspect handler   -> returns { ..., llm: client.info }            (state: $.inspect.llm)
Resurrect handler -> returns { ..., llm: client.info }            (state: $.resurrect.llm)
State machine     -> Report payload gets inspectLlm, resurrectLlm  (objectAt)
Report logic      -> report.llm = { inspect, resurrect }
```

- `report-schema.ts`: `llm: z.object({ inspect: llmInfoSchema, resurrect: llmInfoSchema }).optional()`,
  `llmInfoSchema = { provider: enum, model: string }` (single definition in `services/shared`).
- `apps/web/lib/types.ts` mirrors it (known duplication, called out in the README) and the
  Soul Report header shows "Analysed by gemini · gemini-3.8-flash" for non-pending reports.
- If two steps ran on different models the report shows both. Because the fallback is
  manual, a mixed run only happens if someone changes `GEMINI_MODEL` mid-run.
- Different models yield different behavioural specs, so a "soul verified" result is
  comparable only within one model. The README says so (R10.3).

## 12. CDK impact (R2.3, R9)

- `pipelineEnv` gains `LLM_PROVIDER: 'bedrock'`. `BEDROCK_MODEL_ID` and every IAM
  statement stay as they are. The sandbox Lambda still gets no environment.
- No new dependency in any Lambda bundle (Gemini and Ollama use Node's `fetch`).
  `esbuild` keeps `@aws-sdk/*` external; the dynamic import means the Bedrock SDK is
  only loaded on the Bedrock path.
- Verification: `cdk synth` before and after; the only diff in the pipeline template is
  the new environment variable and the extra Report state-machine payload fields.
- Not changed: Gemini or Ollama on deployed Lambdas. They are for local use; the
  follow-up local-runner spec is where they get exercised end to end.

## 13. Test design (R8)

All HTTP is mocked by passing `fetchFn` returning `new Response(JSON.stringify(body), {status, headers})`;
`sleep` records waits; `random` is injected. No network, no key, no AWS.

| Area | Cases |
| --- | --- |
| engine | cap clamp for every provider (request over 4096 is sent as 4096); repair success; repair failure; truncation is not repaired; retry count `retries+1`; backoff values exact (jitter `random=()=>1` gives the full delay, `()=>0` gives half); `Retry-After` seconds and date; `Retry-After` above the cap gives up immediately; events carry no bodies |
| bedrock (moved) | the existing 10 tests, edits limited to import paths and renamed identifiers |
| gemini | success (request URL, headers, body shape exact, key in header and absent from URL); invalid JSON then repaired; 429 then success; 429 exhausted (message names provider, model, attempts, midnight Pacific, fallback model); 503 retried; 400 and 403 not retried; 404 gives the model hint; `blockReason`; `SAFETY` finish; `MAX_TOKENS` with `thoughtsTokenCount`; thought parts ignored; missing key and bad model id fail at creation; thinking level `none` omits the field |
| ollama | success (URL, body, `num_ctx`, `num_predict`); `done_reason: length`; 404 model hint; ECONNREFUSED (real error shape built in the test) gives the "ollama serve" message and no retry; 500 retried; context guard error with numbers |
| factory | default is bedrock; each value; case/space tolerant; invalid value lists the three; gemini and ollama never import the AWS SDK (a mocked module that fails on load is not triggered) |
| secrets | leak test: a recognisable fake key is pushed through every Gemini error path (401, 403, 429 exhausted, 500, block, truncation, network error whose message echoes the key) and asserted absent from messages, `String(err)`, `JSON.stringify(err)`, the event log and `console` output; repository scan for `AIza...`; `git check-ignore` assertions for `.env`, `.env.local`, `.env.example`, `.kiro/...` |
| report | `llm` present in the built report and accepted by the schema; absent `llm` still validates (old reports) |
| inspect / resurrect | handlers return `llm: client.info` (tested through the logic/handler boundary with a fake `LlmClient`) |

Property-based tests (fast-check): `computeDelayMs` is monotonic and never exceeds
`maxWaitMs`; `redactSecrets` output never contains the secret for any string containing
it; `parseRetryAfter` never returns a negative number.

## 14. Risks

| Risk | Mitigation |
| --- | --- |
| Model names and endpoints rotate (Google's docs show new generations and deprecations) | models are configuration; the 404 hint says so; endpoint and URL building live in one function |
| `x-goog-api-key` may be rejected by `generateContent` | closed by the live check; documented fallback keeps the key out of logs either way |
| Free tier content is used to improve Google's products | stated in README and `KIRO_USAGE.md` (R10.2); do not send private code |
| Small local models produce invalid JSON more often | one repair retry, `format:"json"`, README says Ollama is a low-priority backup |
| Ollama prompt truncation | explicit `num_ctx` and the pre-flight size guard |
| Thinking tokens consume the cap | `thinkingLevel: LOW` default, distinct `MAX_TOKENS` error, observed by the check script |
| Refactor breaks the production Bedrock path | old tests are moved, not rewritten; `cdk synth` diff; Bedrock retry numbers unchanged |

## 15. Decisions needed at design approval

1. **Gemini retry schedule** (4 retries, 2 s base, 60 s cap, equal jitter, about 30 s
   worst case). OK, or do you want a longer patience for local runs (the free per-minute
   limit can take a full minute to clear)?
2. **Remove `bedrock.ts` outright** (no shim) and update the two call sites. OK?
3. **Ollama `num_ctx` default 32768 with a hard error on oversize prompts**, rather than
   letting Ollama truncate silently. OK?
4. **Show the model in the Soul Report page** (small UI line + type) in addition to the JSON. OK?
5. **Add `tsx` as a dev dependency** so `npm run llm:check` works. OK?

## 16. Amendments made at approval

1. **Advertised waits.** If a 429 (or any retryable reply) carries a `Retry-After` header
   (seconds or HTTP date) or Google's `retryDelay` (a protobuf duration string such as `"30s"`
   inside `error.details[]`), that value is used **instead of** the computed backoff, capped at
   60 s. This replaces the section 6 rule "give up at once if it exceeds the cap": the engine now
   waits min(advertised, 60 s) and keeps retrying within the retry budget. If the advertised
   wait exceeded the cap, the final error says so, so a daily-quota case is not hidden.
2. **`bedrock.ts` is removed, Bedrock support is not.** The code lives on as
   `BedrockClient implements LlmClient` (`llm/providers/bedrock.ts`). `GeminiClient` and
   `OllamaClient` are classes of the same shape, all extending a shared `EngineClient`.
   `createLlmClient()` still defaults to Bedrock and CDK sets `LLM_PROVIDER=bedrock`;
   T10 proves the rest of the deployed configuration is unchanged by diffing templates.
3. **Ollama `num_ctx` default 32768**, hard `LlmConfigError` when the estimated prompt plus the
   output cap does not fit (no silent truncation). Unchanged from section 7.3.
4. **UI wording.** The Soul Report page shows `Resurrected with <provider> / <model>`
   (the Resurrect step's client) and, only when the Inspect step used a different one,
   `Inspected with <provider> / <model>`.
5. **`tsx` is a dev dependency** and `npm run llm:check` loads `.env` with `--env-file`.
