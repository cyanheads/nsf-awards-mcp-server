/**
 * @fileoverview Counts the work a function does, so that a test can compare two sizes of input
 * without a clock.
 * @module tests/helpers/count-steps
 */

import { Session } from 'node:inspector/promises';
import { setFlagsFromString } from 'node:v8';

// V8 stops counting the calls of a function once it has optimized it. Each test file has a process
// of its own, so this slows no other.
setFlagsFromString('--no-opt');
setFlagsFromString('--no-maglev');

const session = new Session();
session.connect();
await session.post('Profiler.enable');
await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });

/** Runs in `src/services/` since the last call, over every function, branch, and loop body. */
async function takeSteps(): Promise<number> {
  const { result } = await session.post('Profiler.takePreciseCoverage');
  return result
    .filter(({ url }) => url.includes('/src/services/'))
    .flatMap(({ functions }) => functions.flatMap(({ ranges }) => ranges))
    .reduce((steps, { count }) => steps + count, 0);
}

/** How often the functions, branches, and loop bodies in `src/services/` run while `action` does. */
export async function countSteps(action: () => unknown): Promise<number> {
  await takeSteps();
  action();
  return takeSteps();
}

/** How many times more work `action` does for twice the input: about 2 when its cost is linear. */
export async function growth(action: (size: number) => unknown, size: number): Promise<number> {
  const single = await countSteps(() => action(size));
  return (await countSteps(() => action(size * 2))) / single;
}
