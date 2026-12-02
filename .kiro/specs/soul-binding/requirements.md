# Soul-Binding — Requirements

## 1. Overview
The heart of the product: learn what the original package *does*, and capture that behaviour as a deterministic, replayable snapshot. Three Lambdas are involved:

- **Inspect**: sends the package source to Bedrock and gets back a zod-validated JSON behavioural spec of the public API (functions, parameter types, return types, edge cases).
- **BindSoul**: turns the behavioural spec into a *property descriptor* (data, not generated code) — fast-check arbitraries per parameter type — and invokes the sandbox to run the properties against the ORIGINAL code, recording input/output pairs as the "soul snapshot" in S3.
- **Sandbox**: loads code from S3, installs dependencies with `--ignore-scripts`, runs fast-check with a fixed seed and a time limit, and returns results. Its IAM role has only CloudWatch Logs permissions.

## 2. Functional requirements
- FR1: All Bedrock calls go through one shared module (`services/shared/bedrock.ts`) with: max-tokens cap (≤ 4096), retry with exponential backoff on throttling/5xx, and one repair retry when the model returns invalid JSON, feeding the validation errors back to the model.
- FR2: The behavioural spec is validated by a zod schema before use; 1–50 functions, each with name, purpose, typed params, return type, and edge cases.
- FR3: Inspect caps the source sent to the model (150 KB concatenated) and stores the validated spec at `jobs/{jobId}/spec.json`.
- FR4: BindSoul converts the spec into a property descriptor stored at `jobs/{jobId}/properties.json`. The descriptor is *data*: per property, a parameter-arbitrary kind from a fixed set (`string`, `integer`, `number`, `boolean`, `stringArray`, `numberArray`, `dateString`, `json`), a per-property seed, and a run count. The same descriptor is reused unchanged when verifying the resurrected code.
- FR5: Property runs are deterministic: a fixed global seed (`424242`) offset by the property index, recorded in the snapshot, so old and new code see the exact same inputs.
- FR6: The sandbox never executes package code before `npm install --ignore-scripts --no-audit --no-fund --omit=dev` has installed dependencies; lifecycle scripts are never run.
- FR7: The sandbox enforces a wall-clock deadline and returns a snapshot even when individual properties error (a property that throws is recorded, not fatal).
- FR8: The soul snapshot (JSON: per-property samples of input vectors and outputs) is stored at `jobs/{jobId}/soul-snapshot.json`.
- FR9: Non-JSON-serializable outputs are sanitized deterministically (undefined → null, BigInt/functions/circular → a placeholder marker), never a crash.

## 3. Non-functional
- NFR1: Bedrock interaction is injectable; unit tests never call the real model.
- NFR2: The sandbox runner takes an injected module loader, so it is testable against local fixture packages.
- NFR3: Determinism is proven by a test: two runs of the same descriptor against the same code produce byte-identical snapshot JSON (inputs).

## 4. Known limitation (documented, deferred)
Installing the original package's dependencies requires registry egress from the sandbox. Full egress lockdown (VPC with an allow-listed proxy) is deferred; the sandbox Lambda keeps zero IAM permissions, `--ignore-scripts`, deadline, and memory caps. The architecture doc records this.
