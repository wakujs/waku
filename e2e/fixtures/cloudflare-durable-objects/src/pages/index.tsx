export default async function HomePage() {
  // Imported on render, not at the top: `waku build` loads this module in
  // Node to read `getConfig`, where `cloudflare:workers` does not exist.
  // eslint-disable-next-line import/no-unresolved
  const { env } = await import('cloudflare:workers');
  const counter = env.COUNTER.get(env.COUNTER.idFromName('home'));
  const count = await counter.increment();
  return <div data-testid="count">COUNT={count}</div>;
}

export const getConfig = async () => ({ render: 'dynamic' }) as const;
