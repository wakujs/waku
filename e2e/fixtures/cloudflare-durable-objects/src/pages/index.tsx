// eslint-disable-next-line import/no-unresolved
import { env } from 'cloudflare:workers';

export default async function HomePage() {
  const counter = env.COUNTER.get(env.COUNTER.idFromName('home'));
  const count = await counter.increment();
  return <div data-testid="count">COUNT={count}</div>;
}

export const getConfig = async () => ({ render: 'dynamic' }) as const;
