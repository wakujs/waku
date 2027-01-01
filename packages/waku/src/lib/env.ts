// The use of `globalThis` in this file is more or less a hack.
// It should be revisited with a better solution.

export function setAllEnv(newEnv: Readonly<Record<string, unknown>>) {
  globalThis.__WAKU_SERVER_ENV__ = newEnv;
}

export function getEnv(key: string): string | undefined {
  const value = globalThis.__WAKU_SERVER_ENV__?.[key];
  return typeof value === 'string' ? value : undefined;
}
