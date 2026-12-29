import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<string[]>();

export const getLabels = () => storage.getStore() ?? [];

export const runWithLabel = <T>(label: string, fn: () => T) =>
  storage.run([...getLabels(), label], fn);
