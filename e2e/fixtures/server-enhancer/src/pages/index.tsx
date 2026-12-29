import { getLabels } from '../lib/labels';

export default function StaticPage() {
  return <p data-testid="labels">{getLabels().join(' ')}</p>;
}

export const getConfig = async () => ({ render: 'static' }) as const;
