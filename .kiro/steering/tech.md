# Tech stack and conventions

## Language
- TypeScript everywhere (strict mode). Node.js 20+ runtime for all Lambdas.
- Use ES modules.

## Frontend
- Next.js (App Router) exported as a static site, plus Tailwind CSS.
- Hosted on AWS (Amplify Hosting, or S3 + CloudFront).
- Calls the backend only through the REST API (no direct AWS SDK use in the browser).

## Backend (AWS, serverless)
- **Infrastructure as code: AWS CDK v2 (TypeScript).** No resources created by hand in the console.
- **API Gateway (REST)** with a usage plan and throttling to limit cost.
- **AWS Lambda** for each pipeline step.
- **AWS Step Functions (Standard)** orchestrates the ritual: Exhume → Inspect → BindSoul → Resurrect → VerifySoul → Report. Use retries with backoff and a Catch on every step that records the failure.
- **Amazon Bedrock** for LLM calls (a Claude model available in the deployment region). Centralize all Bedrock calls in one module with prompt templates, JSON-schema-validated outputs, and a max-tokens limit.
- **Amazon DynamoDB** (on-demand) for the jobs table: jobId, packageName, version, status, step timestamps, summary metrics.
- **Amazon S3** for package tarballs, generated code, test results and Soul Report JSON. Block all public access; serve through the API or CloudFront.
- **Sandbox Lambda:** runs the original and resurrected code with fast-check. It has its own IAM role with NO permissions beyond writing logs, a 60 s timeout, a memory cap, and never receives AWS credentials or secrets as input.

## External public data
- npm registry API (package metadata and tarballs).
- OSV.dev API (known vulnerabilities).

## Testing
- Vitest for unit tests.
- fast-check for property-based tests, both inside the product (generated soul tests) and for our own code (parsers, report schema, badge generator, diff logic).
- Every Lambda handler has unit tests with the AWS SDK mocked.

## Code conventions
- Small pure functions; side effects (AWS, network) live at the edges.
- Validate all external and LLM output with zod schemas before use.
- No `any`. No broad try/catch that swallows errors; log and rethrow with context.
- Tests must assert real behaviour (never import-only or tautological tests).
