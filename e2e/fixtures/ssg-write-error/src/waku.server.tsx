import adapter from 'waku/adapters/default';

export default adapter({
  handleRequest: async () => {},
  handleBuild: async ({ generateFile }) => {
    await generateFile('occupied/file.txt', '');
    const [body, sibling] = new ReadableStream<Uint8Array>().tee();
    try {
      await generateFile('occupied', body);
    } finally {
      await sibling.cancel();
    }
  },
});
