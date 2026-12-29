import type { Unstable_ServerEnhancer as ServerEnhancer } from 'waku/server';
import { runWithLabel } from '../../lib/labels';

const innerEnhancer: ServerEnhancer = (handlers) => ({
  ...handlers,
  handleRequest: (input, utils) =>
    runWithLabel(`inner:${input.req.headers.get('x-visitor') ?? 'guest'}`, () =>
      handlers.handleRequest(input, utils),
    ),
  handleBuild: (utils) => runWithLabel('inner:build', () => handlers.handleBuild(utils)),
});

export default innerEnhancer;
