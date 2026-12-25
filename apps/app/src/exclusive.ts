let last: Promise<unknown> = Promise.resolve();

/** One account task at a time (backup, vault): two rounds crossing each other could put an old copy back. */
export function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = last.then(task, task);
  last = run.catch(() => undefined);
  return run;
}
