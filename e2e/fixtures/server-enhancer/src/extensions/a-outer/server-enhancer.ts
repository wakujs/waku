import type { Unstable_ServerEnhancer as ServerEnhancer } from 'waku/server';
import { runWithLabel } from '../../lib/labels';

const outerEnhancer: ServerEnhancer = (handlers) => ({
  ...handlers,
  handleRequest: (input, utils) =>
    runWithLabel(`outer:${input.req.headers.get('x-visitor') ?? 'guest'}`, () =>
      handlers.handleRequest(input, utils),
    ),
  handleBuild: (utils) => runWithLabel('outer:build', () => handlers.handleBuild(utils)),
});

export default outerEnhancer;
