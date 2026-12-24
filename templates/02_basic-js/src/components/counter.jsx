'use client';

import { useState } from 'react';

export function Counter() {
  const [count, setCount] = useState(0);

  const handleIncrement = () => setCount((c) => c + 1);

  return (
    <button
      onClick={handleIncrement}
      className="bg-red-600 hover:bg-red-700 mt-4 rounded-md px-3 py-1.5 text-sm font-medium text-white"
    >
      Count: {count}
    </button>
  );
}
