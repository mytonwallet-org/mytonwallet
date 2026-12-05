import type { ElementRef, TeactNode } from '../../lib/teact/teact';
import React, { memo, useRef } from '../../lib/teact/teact';

import type { AgentV2SupportRequestSource } from '../../api/agentV2/types';

import buildClassName from '../../util/buildClassName';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useShowTransition from '../../hooks/useShowTransition';

import Button from '../ui/Button';
import Transition from '../ui/Transition';
import AgentMenu from './AgentMenu';

import styles from './AgentHeader.module.scss';

interface OwnProps {
  ref?: ElementRef<HTMLDivElement>;
  isScrolled?: boolean;
  /** Shows the trailing "…" button of the chat menu once the menu has an item */
  isMenuVisible?: boolean;
  /** The chat's name; without it the header says "Agent" */
  title?: string;
  /** Stands in the title's place, as the news feed's view switch */
  titleContent?: TeactNode;
  /** The emoji the agent gave the chat */
  icon?: string;
  /** The gray line under the name that tells that support has the chat */
  subtitle?: string;
  /** Shows the leading Back button, which goes back to the chat list */
  onBack?: NoneToVoidFunction;
  onReportProblem?: NoneToVoidFunction;
  /** Puts Contact Support first in the "…" menu, enabled by `canRequestSupport` */
  onRequestSupport?: (source: AgentV2SupportRequestSource) => void;
  canRequestSupport?: boolean;
  /** Offers to close the chat's open support request in the "…" menu */
  onCloseSupport?: NoneToVoidFunction;
  onDelete?: NoneToVoidFunction;
}

function AgentHeader({
  ref: externalRef,
  isScrolled = false,
  isMenuVisible,
  title,
  titleContent,
  icon,
  subtitle,
  onBack,
  onReportProblem,
  onRequestSupport,
  canRequestSupport = false,
  onCloseSupport,
  onDelete,
}: OwnProps) {
  const lang = useLang();
  const localRef = useRef<HTMLDivElement>();
  const ref = externalRef ?? localRef;

  // A chat that has its menu has it from the start, as after the layout changes; a new chat's menu fades in, as does a
  // menu that gets its first item. A menu without items shows no button.
  const { ref: menuRef, shouldRender: shouldRenderMenu } = useShowTransition<HTMLDivElement>({
    isOpen: isMenuVisible && Boolean(onReportProblem || onRequestSupport || onCloseSupport || onDelete),
    withShouldRender: true,
    noMountTransition: true,
  });
  // A screen with the button has it from the start
  const { ref: backButtonRef, shouldRender: shouldRenderBackButton } = useShowTransition<HTMLButtonElement>({
    isOpen: Boolean(onBack),
    withShouldRender: true,
    noMountTransition: true,
    className: false,
  });
  const renderedOnBack = useCurrentOrPrev(onBack, true);
  const getHeader = useLastCallback(() => ref.current);
  const handleRequestSupport = useLastCallback(() => onRequestSupport?.('menu'));

  // A new name or emoji slides in, as when the agent names the chat after its first answer
  const titleSignature = `${icon ?? ''}\u0000${title ?? ''}\u0000${subtitle ?? ''}`;
  const titleKeyRef = useRef({ signature: titleSignature, key: 0 });
  if (titleKeyRef.current.signature !== titleSignature) {
    titleKeyRef.current = { signature: titleSignature, key: titleKeyRef.current.key + 1 };
  }

  return (
    <div
      ref={ref}
      className={buildClassName(styles.header, isScrolled && 'is-scrolled')}
      data-agent-header
    >
      {shouldRenderBackButton ? (
        <Button
          ref={backButtonRef}
          isSimple
          isText
          kind="transparent"
          className={styles.backButton}
          onClick={renderedOnBack}
        >
          <i className={buildClassName(styles.backIcon, 'icon-chevron-left')} aria-hidden />
          <span>{lang('Back')}</span>
        </Button>
      ) : <div />}
      {titleContent ?? (
        <Transition
          name="slideVerticalFade"
          activeKey={titleKeyRef.current.key}
          className={styles.titleTransition}
          slideClassName={styles.titleSlide}
        >
          <span className={buildClassName(styles.headerTitle, subtitle && styles.headerTitleWithSubtitle)}>
            <span className={styles.titleLine} role="heading" aria-level={1}>
              {icon && <span className={styles.titleIcon} aria-hidden>{icon}</span>}
              <span className={styles.titleText}>{title ?? lang('Agent')}</span>
            </span>
            {subtitle && (
              <span className={styles.subtitle}>{subtitle}</span>
            )}
          </span>
        </Transition>
      )}
      {shouldRenderMenu ? (
        <div ref={menuRef} className={styles.menuCell}>
          <AgentMenu
            className={styles.menuButton}
            menuClassName={styles.menu}
            getContainer={getHeader}
            canRequestSupport={canRequestSupport}
            onRequestSupport={onRequestSupport && handleRequestSupport}
            onReportProblem={onReportProblem}
            onCloseSupport={onCloseSupport}
            onDelete={onDelete}
          />
        </div>
      ) : <div className={styles.menuPlaceholder} />}
    </div>
  );
}

export default memo(AgentHeader);
