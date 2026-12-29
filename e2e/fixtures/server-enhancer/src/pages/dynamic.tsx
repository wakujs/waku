import { Suspense } from 'react';
import { getLabels } from '../lib/labels';

const StreamedLabels = async () => {
  await new Promise((resolve) => setTimeout(resolve, 100));
  return <p data-testid="streamed-labels">{getLabels().join(' ')}</p>;
};

export default function DynamicPage() {
  return (
    <>
      <p data-testid="labels">{getLabels().join(' ')}</p>
      <Suspense fallback="Loading...">
        <StreamedLabels />
      </Suspense>
    </>
  );
}

export const getConfig = async () => ({ render: 'dynamic' }) as const;
