import { readFileSync } from 'node:fs';
import { getEnv } from 'waku';
import { Counter } from '../components/counter';

export default async function HomePage() {
  return (
    <div>
      <p data-testid="private-file">{readFileSync('./app/private/private.txt', 'utf8')}</p>
      <p data-testid="env-file">{getEnv('ENV_FILE')}</p>
      <Counter />
    </div>
  );
}

export const getConfig = async () => ({ render: 'dynamic' }) as const;
