import type { TeactNode } from '../../lib/teact/teact';
import React from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import Button from '../ui/Button';
import Modal from '../ui/Modal';

import styles from './ConsentSheet.module.scss';

interface OwnProps {
  isOpen: boolean;
  title: TeactNode;
  children: TeactNode;
  buttonText: string;
  isButtonDisabled?: boolean;
  isButtonLoading?: boolean;
  dialogClassName?: string;
  onConfirm: NoneToVoidFunction;
  onClose: NoneToVoidFunction;
}

/**
 * A consent the user gives once: the app's bottom sheet on mobile and a centred modal on desktop. The sheet sizes to
 * its content up to the screen height, and past that the content scrolls above the button, which stays at the bottom.
 * The close button, a swipe down, a tap outside, Back or Escape closes it.
 */
export default function ConsentSheet({
  isOpen, title, children, buttonText, isButtonDisabled, isButtonLoading, dialogClassName, onConfirm, onClose,
}: OwnProps) {
  return (
    <Modal
      isOpen={isOpen}
      title={title}
      hasCloseButton
      forceBottomSheet
      dialogClassName={dialogClassName}
      contentClassName={styles.sheet}
      onClose={onClose}
    >
      <div className={buildClassName(styles.scroll, 'custom-scroll')}>
        <div className={styles.content}>{children}</div>
      </div>
      <div className={styles.footer}>
        <Button
          className={styles.button}
          isPrimary
          isDisabled={isButtonDisabled}
          isLoading={isButtonLoading}
          onClick={onConfirm}
        >
          {buttonText}
        </Button>
      </div>
    </Modal>
  );
}

export function ConsentFeatures({ children }: { children: TeactNode }) {
  // Safari drops list semantics when `list-style: none` is applied
  // eslint-disable-next-line jsx-a11y/no-redundant-roles
  return <ul className={styles.features} role="list">{children}</ul>;
}

export function ConsentFeature({ icon, children }: { icon: string; children: TeactNode }) {
  return (
    <li className={styles.feature}>
      <span className={styles.featureIcon} aria-hidden>
        <i className={`icon-${icon}`} />
      </span>
      <span className={styles.featureText}>{children}</span>
    </li>
  );
}

export function ConsentDisclosure({ children }: { children: TeactNode }) {
  return <div className={styles.disclosure}>{children}</div>;
}

export function ConsentDisclosureParagraph({ children }: { children: TeactNode }) {
  return <p className={styles.disclosureText}>{children}</p>;
}
