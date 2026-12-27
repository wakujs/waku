'use client';

import { useEffect, useState } from 'react';

export const TickerClient = ({ ticks }: { ticks: AsyncIterable<number> }) => {
  const [count, setCount] = useState<number>();
  useEffect(() => {
    void (async () => {
      for await (const tick of ticks) {
        setCount(tick);
      }
    })();
  }, [ticks]);
  return <p data-testid="tick">{count}</p>;
};
