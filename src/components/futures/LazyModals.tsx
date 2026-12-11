import React, { memo } from '../../lib/teact/teact';
import { withGlobal } from '../../global';

import { loadChunk } from './helpers/loadChunk';

import useChunk from '../../hooks/useChunk';

interface StateProps {
  isRequested: boolean;
}

function LazyModals({ isRequested }: StateProps) {
  const chunk = useChunk(loadChunk, isRequested);

  if (!chunk) return undefined;

  return (
    <>
      <chunk.TradeModal />
      <chunk.OperationToast />
      <chunk.ActivityModal />
    </>
  );
}

export default memo(withGlobal((global): StateProps => ({
  isRequested: Boolean(global.perps.trade || global.perps.openedActivity || global.perps.feedback),
}))(LazyModals));
