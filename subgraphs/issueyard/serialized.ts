const chains = new Map<string, Promise<unknown>>();

/** Runs `task` after every earlier task of the same `key` has settled, so one key's tasks never overlap. */
export function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
  const result = (chains.get(key) ?? Promise.resolve()).then(task, task);
  const tail = result.catch(() => undefined);
  chains.set(key, tail);
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });
  return result;
}
