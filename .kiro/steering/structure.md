# Repository structure

```
/
├── .kiro/                 # specs, steering, hooks, settings (NEVER gitignore)
├── apps/
│   └── web/               # Next.js frontend (Graveyard, Ritual timeline, Soul Report)
├── services/
│   ├── pipeline/          # Lambda handlers, one folder per step
│   │   ├── exhume/
│   │   ├── inspect/
│   │   ├── bind-soul/
│   │   ├── resurrect/
│   │   ├── verify-soul/
│   │   └── report/
│   ├── sandbox/           # isolated runner for original vs resurrected code
│   ├── local-ritual/      # the whole ritual on one machine (scripts/local-pipeline.mts)
│   ├── api/               # API Gateway handlers (start job, get job, list graveyard, badge)
│   └── shared/            # bedrock client, zod schemas, types, npm and OSV clients
├── infra/                 # AWS CDK app (stacks: data, pipeline, api, web)
├── demo-data/             # pre-computed Soul Reports for the Graveyard
├── docs/                  # architecture diagram, KIRO_USAGE.md write-up
├── LICENSE                # MIT
└── README.md
```

## Rules
- Shared types and zod schemas live only in `services/shared`. Do not duplicate them.
- Each Lambda folder contains `handler.ts`, `logic.ts` (pure functions) and `*.test.ts`.
- The frontend never imports from `services/` except shared types.
