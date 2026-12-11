import type { VirtualElement } from '../../lib/teact/teact';
import { useLayoutEffect, useRef } from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import useSyncEffect from '../../hooks/useSyncEffect';

type OwnProps = {
  containerId?: string;
  className?: string;
  style?: string;
  children: VirtualElement;
};

export const DEFAULT_PORTAL_CONTAINER_SELECTOR = '#portals';

function Portal({
  containerId, className, style, children,
}: OwnProps): TeactJsx {
  const elementRef = useRef<HTMLDivElement>();
  if (!elementRef.current) {
    elementRef.current = document.createElement('div');
  }

  // The content's layout effects run before this component's own, so the element joins its container during render,
  // before the content renders into it
  useSyncEffect(() => {
    const container = document.querySelector<HTMLDivElement>(containerId || DEFAULT_PORTAL_CONTAINER_SELECTOR);
    if (!container) {
      return;
    }

    const element = elementRef.current!;

    if (className) {
      element.className = className;
    }

    if (style) {
      element.style.cssText = style;
    }

    if (element.parentElement !== container) {
      container.appendChild(element);
    }
  }, [className, style, containerId]);

  useLayoutEffect(() => {
    const element = elementRef.current!;

    return () => {
      TeactDOM.render(undefined, element);
      element.remove();
    };
  }, []);

  TeactDOM.render(children, elementRef.current);

  return undefined;
}

export default Portal;
