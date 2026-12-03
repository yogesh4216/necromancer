# Soul-Binding — Tasks

> Checkbox note: this list was written after the work shipped, so every box was ticked at creation. It records what shipped; it was not used as live progress tracking.

- [x] S1: Write spec (requirements, design)
- [x] S2: Behavioural spec + property descriptor + soul snapshot schemas (zod)
- [x] S3: services/shared/bedrock.ts — centralized client, token cap, backoff retries, JSON repair retry
- [x] S4: Property descriptor builder (pure) + fixed seeds
- [x] S5: Sandbox soul-runner harness (injectable module loader, deadline, sanitization)
- [x] S6: Sandbox package setup (extract + npm --ignore-scripts + entry resolution)
- [x] S7: Sandbox Lambda handler
- [x] S8: Inspect Lambda (logic + handler)
- [x] S9: BindSoul Lambda (logic + handler, invokes sandbox)
- [x] S10: Property-based + unit tests for all of the above
- [x] S11: Determinism proof: identical descriptor, identical snapshot inputs
