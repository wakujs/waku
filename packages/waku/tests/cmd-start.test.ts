import { expect, test, vi } from 'vitest';
import { runStart } from '../src/lib/vite-rsc/cmd-start.js';

test('asks for a build when there is none', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`exit ${code}`);
  });
  await expect(runStart({ port: '8080' })).rejects.toThrow('exit 1');
  expect(error).toHaveBeenCalledWith(expect.stringContaining('Run `waku build` first.'));
});
