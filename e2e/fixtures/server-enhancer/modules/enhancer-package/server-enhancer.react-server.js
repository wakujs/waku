const packageEnhancer = (handlers) => ({
  ...handlers,
  handleRequest: async (input, utils) => {
    const response = await handlers.handleRequest(input, utils);
    response?.headers?.set('x-enhancer-package', 'applied');
    return response;
  },
});

export default packageEnhancer;
