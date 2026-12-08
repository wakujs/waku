declare module 'cloudflare:workers' {
  export const env: {
    MAX_ITEMS: number;
    QUEUE: {
      send(message: string): Promise<void>;
    };
  };
  export const waitUntil: (promise: Promise<unknown>) => void;
}

declare class WebSocketPair {
  0: WebSocket;
  1: WebSocket & { accept(): void };
}

interface ResponseInit {
  webSocket?: WebSocket;
}
