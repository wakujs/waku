// A small stand-in for `wrangler types` output, enough for this fixture.
declare module 'cloudflare:workers' {
  export abstract class DurableObject {
    protected ctx: {
      storage: {
        get<T>(key: string): Promise<T | undefined>;
        put<T>(key: string, value: T): Promise<void>;
      };
    };
    constructor(ctx: unknown, env: unknown);
  }
  export const env: {
    COUNTER: {
      idFromName(name: string): unknown;
      get(id: unknown): { increment(): Promise<number> };
    };
  };
}
