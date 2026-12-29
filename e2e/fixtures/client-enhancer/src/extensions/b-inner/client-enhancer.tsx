import type { Unstable_ClientEnhancer as ClientEnhancer } from 'waku/client';
import { LabelProvider } from '../../components/labels';
import { recordRequest } from '../../lib/record-request';

const innerEnhancer: ClientEnhancer = (next) =>
  function renderInner(options) {
    return (
      <LabelProvider label="inner">
        {next({ ...options, rscEnhancers: [recordRequest('inner'), ...options.rscEnhancers] })}
      </LabelProvider>
    );
  };

export default innerEnhancer;
