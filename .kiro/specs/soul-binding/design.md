# Soul-Binding — Design

## The key decision: properties as data, not generated code
BindSoul does NOT generate JavaScript test code. It emits a **property descriptor** (JSON): for each function in the behavioural spec, the parameter arbitrary *kinds* plus a seed. The sandbox contains one generic, unit-tested **soul-runner harness** that interprets the descriptor. This guarantees determinism (no model-generated code variance), lets VerifySoul replay the identical descriptor, and keeps untrusted surface minimal.

## Data flow
```
Inspect:  S3 source files ──bedrock──▶ zod BehaviouralSpec ──▶ S3 spec.json
BindSoul: spec.json ──(pure transform)──▶ PropertyDescriptor ──▶ S3 properties.json
          PropertyDescriptor ──invoke──▶ Sandbox Lambda
Sandbox:  tarball (base64 in the invoke payload) ──extract──▶ npm install --ignore-scripts ──▶ soul-runner
          (fast-check, fixed seeds) ──▶ SoulSnapshot ──▶ response + S3 soul-snapshot.json
```

## Bedrock client (services/shared/bedrock.ts)
`createBedrockJsonClient({ invokeModel?, modelId, maxTokens, sleep? })` exposing `completeJson(schema, {system, user})`:
1. Builds the Anthropic Messages request body; `max_tokens = min(requested, 4096)`.
2. Retries up to 3 times with exponential backoff on `ThrottlingException`, `ServiceUnavailable`, 5xx.
3. Extracts JSON from the reply (strips code fences, first `{` to last `}`), parses, validates with the zod schema.
4. On invalid JSON/schema: one repair retry whose prompt includes the validation errors.
5. `invokeModel` is injectable; tests use fakes.

## Types
`ParamType` (LLM vocabulary) → `ArbitraryKind` (runner vocabulary):
string→string, integer→integer, number→number, boolean→boolean, `string[]`→stringArray, `number[]`→numberArray, object/any→json, date-string→dateString.

`PropertyDescriptor`: { seed, numRuns, packageName, version, entryPoint, properties: [{ id, functionName, params: [{name, kind}], returnType, propertySeed, notes }] }.

`SoulSnapshot`: { jobId, phase: 'original'|'resurrected', seed, results: [{ propertyId, functionName, propertySeed, samples: [{ input: unknown[], output: unknown }], error? }], finishedAt, durationMs }.

## Soul runner (services/sandbox/soul-runner.ts)
`runSoul(descriptor, { loadModule, deadline, numRuns })`:
- `loadModule(entryPoint)` returns the imported module (injected: real handler dynamic-imports the installed package; tests import a fixture).
- For each property: resolve the function; if absent or not callable, record an error result.
- Build arbitraries from kinds; `fc.assert(property(recorder), { numRuns, seed: propertySeed })` where the recorder captures `[...args] → fn(...args)`, always returns true. The seed makes the generated input sequence deterministic.
- Per-property time check against the deadline; on overrun, mark remaining properties `skipped: deadline-exceeded` and stop.
- Outputs sanitized via a strict JSON round-trip (`undefined→null`, `BigInt/Function/Symbol/circular→"[unserializable]"`).

## Package setup (services/sandbox/package-setup.ts)
Decode the base64 tarball from the invoke payload (the sandbox has no S3 access; callers fetch the tarball and pass it in) → `extractPackageTarball` → write to `/tmp/{jobId}` → `npm install --ignore-scripts --no-audit --no-fund --omit=dev` with a 30 s timeout → resolve entry from the package's own `package.json` (`module`/`main`/`exports` fallback `index.js`). The sandbox IAM role: CloudWatch Logs only (enforced in CDK; verified in the synthesized template). Runtime credentials are scrubbed from `process.env` before any package code is imported.

## Lambdas
- `inspect`: handler lists/reads `jobs/{jobId}/original/src/*` (150 KB cap), logic builds the prompt, calls the shared Bedrock client, stores `spec.json`, returns the spec reference.
- `bind-soul`: handler reads `spec.json`, logic builds the descriptor, stores `properties.json`, invokes the sandbox (env `SANDBOX_FUNCTION_NAME`), receives the snapshot, stores `soul-snapshot.json`, returns a summary (properties bound, samples recorded, errors).

## Testing
- Bedrock: fake invoke — happy path, throttling retry, invalid-JSON repair retry, token cap, hard failure after retries.
- Descriptor: spec→descriptor mapping (incl. property-based: arbitrary LLM specs always yield descriptors whose every function has a property and every param a known kind).
- Soul runner: fixture module (`add`, `shout`); samples recorded; same seed twice → identical inputs; deadline enforcement; non-function entry recorded as error; unserializable output sanitized.
- Lambdas' logic: fakes for S3/Bedrock/sandbox-invocation; assert stored keys and invocation payloads.
