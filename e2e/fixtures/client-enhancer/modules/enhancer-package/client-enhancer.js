import { createElement } from 'react';
import { PackageContext } from './context.js';

const recordRequest =
  (requestRsc) =>
  (...args) => {
    (globalThis.__RSC_REQUESTS__ ||= []).push('package');
    return requestRsc(...args);
  };

const packageEnhancer = (next) =>
  function renderPackage(options) {
    return createElement(
      PackageContext,
      { value: 'provided' },
      next({ ...options, rscEnhancers: [recordRequest, ...options.rscEnhancers] }),
    );
  };

export default packageEnhancer;
