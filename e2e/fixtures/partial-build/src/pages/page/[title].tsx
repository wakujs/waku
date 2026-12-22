import fs from 'node:fs';
import { getEnv } from 'waku/server';

export default function Test({
  params: { title },
}: {
  params: { title: string };
}) {
  // HACK record render time for testing purpose
  fs.mkdirSync('dist/e2e/render', { recursive: true });
  // eslint-disable-next-line react-hooks/purity
  fs.writeFileSync(`dist/e2e/render/${title}.txt`, new Date().toISOString());

  return <div data-testid="title">{title}</div>;
}

export async function getConfig() {
  return {
    render: 'static',
    staticPaths: getEnv('PAGES')?.split(',') || [],
  };
}
