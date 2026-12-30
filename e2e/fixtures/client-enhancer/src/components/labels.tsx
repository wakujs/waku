'use client';

import type { ReactNode } from 'react';
import { createContext, useContext, useId } from 'react';

const LabelsContext = createContext<string[] | null>(null);

export const LabelProvider = ({ label, children }: { label: string; children: ReactNode }) => (
  <LabelsContext value={[...(useContext(LabelsContext) ?? []), label]}>{children}</LabelsContext>
);

export const Labels = () => {
  const labels = useContext(LabelsContext);
  if (!labels) {
    throw new Error('missing LabelProvider');
  }
  return (
    <p id={useId()} data-testid="labels">
      {labels.join(' ')}
    </p>
  );
};
