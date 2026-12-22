import type { ReactNode } from 'react';

type CardProps = { title: string; file: string; children: ReactNode };

export function Card({ title, file, children }: CardProps) {
  return (
    <section className="shadow-xs flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-5">
      <h2 className="font-semibold">{title}</h2>
      <div className="grow pb-3 text-gray-600">{children}</div>
      <code className="text-xs text-gray-500">{file}</code>
    </section>
  );
}
