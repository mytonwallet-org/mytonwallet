import type { TeactNode } from '../../lib/teact/teact';
import React, { useRef } from '../../lib/teact/teact';

import useSuccessToastSource from './hooks/useSuccessToastSource';

interface OwnProps {
  children: TeactNode;
}

function SuccessToastSource({ children }: OwnProps) {
  const ref = useRef<HTMLDivElement>();

  useSuccessToastSource(ref);

  return <div ref={ref}>{children}</div>;
}

export default SuccessToastSource;
