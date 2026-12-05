import type { TeactNode } from '../../lib/teact/teact';
import React, {
  useEffect, useLayoutEffect, useRef, useState,
} from '../../lib/teact/teact';

import { requestForcedReflow, requestMeasure } from '../../lib/fasterdom/fasterdom';
import buildClassName from '../../util/buildClassName';
import { animateHeightReveal, animateShift } from '../../util/layoutChangeAnimation';

import useFlag from '../../hooks/useFlag';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import { useMediaQuery } from '../../hooks/useMediaQuery';

import styles from '../tokenInfo/sections/Info.module.scss';
import futuresStyles from './Futures.module.scss';

interface OwnProps {
  description?: string;
  className?: string;
  /** The `InfoMetric` rows under the description */
  children?: TeactNode;
}

/** The Info card of a market: its description, cut to a few lines until Show More or a click on it, and its figures */
function Info({ description, className, children }: OwnProps) {
  const lang = useLang();
  const rootRef = useRef<HTMLElement>();
  const descriptionRef = useRef<HTMLDivElement>();
  const toggleRef = useRef<HTMLButtonElement>();
  const metricsRef = useRef<HTMLDivElement>();
  const previousLayoutRef = useRef<{ descriptionHeight: number; panels: HTMLElement | null; panelsBottom: number }>();
  const [isDescriptionExpanded, expandDescription, collapseDescription] = useFlag();
  const [isDescriptionClamped, setIsDescriptionClamped] = useState(false);
  const hasReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  const handleDescriptionToggle = useLastCallback(() => {
    if (!hasReducedMotion) {
      requestMeasure(() => {
        const paragraph = descriptionRef.current;
        if (!paragraph) return;

        const panels = paragraph.closest<HTMLElement>(`.${futuresStyles.panels}`);
        previousLayoutRef.current = {
          descriptionHeight: paragraph.getBoundingClientRect().height,
          panels,
          panelsBottom: panels?.getBoundingClientRect().bottom ?? 0,
        };
      });
    }

    if (isDescriptionExpanded) collapseDescription();
    else expandDescription();
  });

  const handleDescriptionClick = useLastCallback(() => {
    // A click that ends a text selection leaves the text as it is, so the selection stays
    if (!window.getSelection()?.isCollapsed) return;

    handleDescriptionToggle();
  });

  useLayoutEffect(() => {
    const previousLayout = previousLayoutRef.current;
    previousLayoutRef.current = undefined;
    if (!previousLayout) return;

    // Measure after the clamp changes and start the animation before the new layout is painted.
    requestForcedReflow(() => {
      const root = rootRef.current;
      const paragraph = descriptionRef.current;
      const toggle = toggleRef.current;
      if (!root || !paragraph || !toggle) return;

      const { descriptionHeight, panels, panelsBottom } = previousLayout;
      const height = paragraph.getBoundingClientRect().height;
      const offset = descriptionHeight - height;
      if (!offset) return;

      const cardHeight = root.getBoundingClientRect().height;
      // A taller chart can keep the row height unchanged even when the description expands.
      const panelsOffset = panels ? panelsBottom - panels.getBoundingClientRect().bottom : 0;
      const rootBorderRadius = getComputedStyle(root).borderRadius;
      const paragraphBorderRadius = getComputedStyle(paragraph).borderRadius;

      return () => {
        animateHeightReveal(root, cardHeight + offset, cardHeight, undefined, rootBorderRadius);
        animateHeightReveal(paragraph, descriptionHeight, height, undefined, paragraphBorderRadius);
        animateShift(toggle, 0, offset);
        animateShift(metricsRef.current!, 0, offset);

        if (panels && panelsOffset) {
          for (let element = panels.nextElementSibling; element; element = element.nextElementSibling) {
            if (element instanceof HTMLElement) animateShift(element, 0, panelsOffset);
          }
        }
      };
    });
  }, [isDescriptionExpanded]);

  // The line clamp cuts only a long description, and the panel width sets how many lines it takes. `ResizeObserver`
  // reports the first size right away and runs outside the fasterdom phases, so a measure task reads the sizes.
  useEffect(() => {
    if (!description || isDescriptionExpanded) return undefined;

    const element = descriptionRef.current!;
    const observer = new ResizeObserver(() => {
      requestMeasure(() => {
        // The expansion resizes the text before the observer stops, and the uncut text must not hide Show Less
        if (!element.classList.contains(futuresStyles.descriptionCollapsed)) return;

        setIsDescriptionClamped(element.scrollHeight > element.clientHeight);
      });
    });
    observer.observe(element);

    return () => observer.disconnect();
  }, [description, isDescriptionExpanded]);

  const canToggleDescription = Boolean(description) && isDescriptionClamped;

  return (
    <section ref={rootRef} className={buildClassName(styles.root, className)}>
      <h3 className={styles.title}>{lang('Info')}</h3>

      <div className={styles.details}>
        <div
          ref={descriptionRef}
          className={buildClassName(
            styles.description,
            futuresStyles.description,
            !isDescriptionExpanded && futuresStyles.descriptionCollapsed,
            canToggleDescription && futuresStyles.descriptionToggleable,
          )}
          onClick={canToggleDescription ? handleDescriptionClick : undefined}
        >
          {description || lang('$token_info_no_description')}
        </div>
        {canToggleDescription && (
          <button
            ref={toggleRef}
            type="button"
            className={futuresStyles.descriptionToggle}
            aria-expanded={isDescriptionExpanded}
            onClick={handleDescriptionToggle}
          >
            {lang(isDescriptionExpanded ? 'Show Less' : 'Show More')}
          </button>
        )}

        <div ref={metricsRef} className={styles.metrics}>{children}</div>
      </div>
    </section>
  );
}

export default Info;
