let env: Readonly<Record<string, unknown>> = {};

export function setAllEnv(newEnv: Readonly<Record<string, unknown>>) {
  env = newEnv;
}

export function getEnv(key: string): string | undefined {
  const value = env[key];
  return typeof value === 'string' ? value : undefined;
}
