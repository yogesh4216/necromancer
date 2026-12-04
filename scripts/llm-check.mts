/**
 * One tiny LLM call to prove the configured provider works: prints provider, model,
 * latency, finish reason and token counts. Never prints the key.
 *
 * Usage: npm run llm:check
 *    or: npx tsx --env-file=.env scripts/llm-check.mts
 * Exit:  0 ok, 2 rate limited / no quota, 1 any other failure.
 */
import { describeFailure, exitCodeFor, formatCheck, runLlmCheck } from '../services/shared/src/llm/check.js';
import { consoleEventLogger, createLlmClient } from '../services/shared/src/llm/index.js';

try {
  const result = await runLlmCheck((onEvent) =>
    // Keep the console logger so a rate-limit wait is visible while the check runs.
    createLlmClient({ onEvent: (e) => (onEvent(e), consoleEventLogger(e)) }),
  );
  console.log(formatCheck(result));
  console.log('llm:check OK');
} catch (err) {
  console.error(`llm:check FAILED\n${describeFailure(err)}`);
  process.exitCode = exitCodeFor(err);
}
