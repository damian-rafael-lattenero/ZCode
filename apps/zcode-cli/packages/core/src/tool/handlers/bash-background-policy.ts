import type { BashInput } from "@zcode/contracts";

/**
 * The longest a foreground Bash call may hold the model turn. At expiry the
 * lifecycle commits the live process to the background and the model continues.
 */
export const ASSISTANT_BLOCKING_BUDGET_MS = 10_000;

export function isBashAutoBackgroundEligible(input: BashInput): boolean {
  if (input.run_in_background === true) return false;
  const command = input.command.trim();
  if (command.length === 0) return false;
  const firstToken = command.split(/\s+/u)[0];
  return firstToken !== "sleep";
}

/**
 * A foreground command's timeout is its handoff deadline, capped at ten
 * seconds. Background and non-eligible commands keep their original timeout.
 */
export function resolveBashAutoBackgroundTimeoutMs(input: BashInput, timeoutMs: number): number {
  return isBashAutoBackgroundEligible(input)
    ? Math.min(timeoutMs, ASSISTANT_BLOCKING_BUDGET_MS)
    : timeoutMs;
}
