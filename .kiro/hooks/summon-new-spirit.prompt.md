The user asked to "Summon a new spirit": resurrect one more npm package and add it to demo-data/.

1. Ask: "Which npm package shall I resurrect?" and wait for the answer. Validate it with the npm name rule used in services/shared/src/npm-client.ts (isValidPackageName). Stop if invalid.
2. Find the deployed endpoints. Do not guess: run
   `aws cloudformation describe-stacks --stack-name NecromancerApi --query "Stacks[0].Outputs"` and
   `aws cloudformation describe-stacks --stack-name NecromancerData --query "Stacks[0].Outputs"`.
   If the stacks are not deployed or credentials are missing, say so and stop. Never invent URLs.
3. POST {api}/jobs with {"packageName": "<name>"}. A 429 means the daily quota is used up: report it and stop. A 200 with cached:true means it already ran: use that jobId.
4. Poll GET {api}/jobs/{jobId} every 5 s, printing each step as `step` changes, until status is not RUNNING (give up after 10 minutes).
5. If status is REJECTED_OVERSIZE or FAILED, show failureReason and stop. Do not write a report.
6. Otherwise download the report: `aws s3 cp s3://<BucketName>/jobs/<jobId>/soul-report.json demo-data/reports/<name>.json` (replace "/" in scoped names with "__"). Validate it against soulReportSchema in services/shared/src/report-schema.ts before keeping it.
7. Run `node scripts/copy-demo-data.mjs` and rebuild apps/web. Report the final status, vulnerabilities removed, properties verified, and any diverging property. Do not commit unless asked.
