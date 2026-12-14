'use client';

import { useEffect, useState } from 'react';
import { Echo } from './echo.js';

export function ClientEcho({ params: { echo } }: { params: { echo: string } }) {
  const [timeStamp, setTimestamp] = useState(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => setTimestamp(Date.now()), 1000);
    return () => clearInterval(interval);
  });
  return <Echo echo={echo} timestamp={timeStamp} />;
}
