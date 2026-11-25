/** A tiny concurrency limiter: results keep the order of the tasks. */

/** Runs `tasks` with at most `limit` at a time. */
export async function pooled<T>(tasks: readonly (() => Promise<T>)[], limit = 8): Promise<T[]> {
  const out: T[] = new Array<T>(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      const task = tasks[i];
      if (task) out[i] = await task();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return out;
}
