# Security and cost guardrails (always apply)

## Security
- Treat every npm package as untrusted code. Execute it ONLY inside the sandbox Lambda, never in the API or pipeline Lambdas.
- The sandbox role has no AWS permissions except CloudWatch Logs.
- Never install packages with lifecycle scripts enabled: use `npm install --ignore-scripts`.
- Never commit secrets, keys or account IDs. Read configuration from environment variables or SSM Parameter Store.
- Least-privilege IAM for every function: scope S3 access to one bucket prefix and DynamoDB access to one table.

## Cost (the app must stay online for free until Jan 29, 2027)
- API Gateway throttling: 2 requests/second, burst 5, plus a daily quota on live resurrections.
- Reject packages larger than 200 KB unpacked.
- Cap Bedrock output tokens on every call. Cache results by package@version: never resurrect the same version twice.
- DynamoDB on-demand billing, short CloudWatch log retention (7 days), S3 lifecycle rule to expire temp files after 7 days.
- No NAT gateways, no always-on servers, no provisioned concurrency.
- The Graveyard page reads pre-computed reports from S3 and makes zero Bedrock calls.
