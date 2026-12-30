import type { Unstable_ClientEnhancer as ClientEnhancer } from 'waku/client';
import { LabelProvider } from '../../components/labels';
import { recordRequest } from '../../lib/record-request';

const outerEnhancer: ClientEnhancer = (next) =>
  function renderOuter(options) {
    return (
      <LabelProvider label="outer">
        {next({ ...options, rscEnhancers: [recordRequest('outer'), ...options.rscEnhancers] })}
      </LabelProvider>
    );
  };

export default outerEnhancer;
