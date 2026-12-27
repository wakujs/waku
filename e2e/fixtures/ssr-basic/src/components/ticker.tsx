import { TickerClient } from './ticker-client.js';

let liveTickerCount = 0;

export const getLiveTickerCount = () => liveTickerCount;

async function* tick() {
  liveTickerCount++;
  try {
    for (let count = 0; ; count++) {
      yield count;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } finally {
    liveTickerCount--;
  }
}

export const Ticker = () => (
  <html>
    <head>
      <title>Ticker</title>
    </head>
    <body>
      <TickerClient ticks={tick()} />
    </body>
  </html>
);
