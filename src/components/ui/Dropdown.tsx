import type { TeactNode } from '../../lib/teact/teact';
import React, { memo, useMemo, useRef, useState } from '../../lib/teact/teact';

import type { IAnchorPosition } from '../../global/types';

import buildClassName from '../../util/buildClassName';

import useFlag from '../../hooks/useFlag';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import DropdownItemContent from './DropdownItemContent';
import DropdownMenu from './DropdownMenu';
import Spinner from './Spinner';

import styles from './Dropdown.module.scss';

export interface DropdownItem<T extends string = string> {
  value: T;
  name: string;
  selectedName?: string;
  description?: string | TeactNode;
  icon?: string | TeactNode;
  iconClassName?: string;
  overlayIcon?: string;
  fontIcon?: string;
  fontIconClassName?: string;
  isDisabled?: boolean;
  isDangerous?: boolean;
  withDelimiter?: boolean;
  withDelimiterAfter?: boolean;
  noTranslate?: boolean;
  testId?: string;
  /** A menu keeps open after this item, which shows another page of items, as a submenu does */
  shouldKeepOpen?: boolean;
  /**
   * With a pointer, the item opens these items in a menu beside it, as a desktop submenu does, rather than being
   * selected; on a touch screen it is selected as any other item
   */
  subItems?: DropdownItem<T>[];
}

interface OwnProps<T extends string> {
  label?: string;
  selectedValue?: T;
  items: DropdownItem<T>[];
  className?: string;
  labelClassName?: string;
  itemClassName?: string;
  buttonClassName?: string;
  buttonIconClassName?: string;
  menuClassName?: string;
  theme?: 'light' | 'inherit';
  arrow?: 'caret' | 'chevron' | 'expand';
  menuPositionX?: 'right' | 'left';
  menuPositionY?: 'top' | 'bottom';
  disabled?: boolean;
  withPortal?: boolean;
  shouldTranslateOptions?: boolean;
  isLoading?: boolean;
  buttonPrefix?: TeactNode;
  testId?: string;
  onChange?: (value: T) => void;
  /** Opens a picker of the caller's own in place of the menu */
  onOpen?: NoneToVoidFunction;
}

const ARROW_ICONS = {
  caret: 'icon-caret-down',
  chevron: 'icon-chevron-down',
  expand: 'icon-expand',
};

const DEFAULT_ARROW = 'caret';
const DEFAULT_MENU_POSITION_X = 'right';

function Dropdown<T extends string>({
  label,
  items,
  selectedValue,
  className,
  labelClassName,
  itemClassName,
  buttonClassName,
  buttonIconClassName,
  menuClassName,
  theme,
  arrow = DEFAULT_ARROW,
  menuPositionX = DEFAULT_MENU_POSITION_X,
  menuPositionY,
  disabled,
  withPortal,
  shouldTranslateOptions,
  isLoading = false,
  buttonPrefix,
  testId,
  onChange,
  onOpen,
}: OwnProps<T>): TeactJsx {
  const lang = useLang();
  const rootRef = useRef<HTMLDivElement>();
  const menuRef = useRef<HTMLDivElement>();
  const [isMenuOpen, openMenu, closeMenu] = useFlag();
  const [menuAnchor, setMenuAnchor] = useState<IAnchorPosition>();
  const withMenu = !onOpen && items.length > 1;
  const isInteractive = withMenu || Boolean(onOpen);
  const isFullyInteractive = Boolean(label);

  const openMenuInPortal = useLastCallback(() => {
    const { left, right, bottom } = rootRef.current!.getBoundingClientRect();
    setMenuAnchor({ x: lang.isRtl ? left : right, y: bottom });
    openMenu();
  });
  const getTriggerElement = useLastCallback(() => rootRef.current);
  const getRootElement = useLastCallback(() => document.body);
  const getMenuElement = useLastCallback(() => menuRef.current);
  const getLayout = useLastCallback(() => ({ withPortal: true }));

  const open = onOpen ?? (withPortal ? openMenuInPortal : openMenu);

  const selectedItem = useMemo<DropdownItem<T>>(() => {
    let item = selectedValue !== undefined && items.find((i) => i.value === selectedValue);
    item ||= { value: '' as T, name: '' };
    return {
      ...item,
      // The button shows the selected item, and only the menu rows carry its test id
      testId: undefined,
      isDisabled: !isFullyInteractive && disabled,
    };
  }, [items, selectedValue, isFullyInteractive, disabled]);

  const handleSelect = useLastCallback((value: T) => {
    if (value !== selectedValue) {
      onChange?.(value);
    }
  });

  if (!items.length) {
    return undefined;
  }

  const fullClassName = buildClassName(
    className,
    isInteractive && styles.interactive,
    isFullyInteractive && styles.wide,
    isFullyInteractive && disabled && styles.disabled,
  );
  const buttonFullClassName = buildClassName(
    styles.button,
    isInteractive && styles.interactive,
    isInteractive && menuClassName,
    theme && styles[theme],
    itemClassName,
    buttonClassName,
  );

  const buttonSuffix = useMemo(() => {
    return isInteractive && (
      <i
        className={buildClassName(styles.buttonIcon, ARROW_ICONS[arrow])}
        aria-hidden
      />
    );
  }, [isInteractive, arrow]);

  return (
    <div
      ref={rootRef}
      className={fullClassName}
      data-testid={testId}
      onClick={isFullyInteractive && !disabled && isInteractive ? open : undefined}
    >
      {label && <span className={buildClassName(styles.label, labelClassName)}>{label}</span>}

      {isLoading ? (
        <Spinner className={styles.spinner} />
      ) : (
        <DropdownItemContent
          item={selectedItem}
          prefix={buttonPrefix}
          suffix={buttonSuffix}
          shouldTranslate={shouldTranslateOptions}
          shouldUseSelectedName
          className={buttonFullClassName}
          iconClassName={buttonIconClassName}
          itemClassName={buildClassName('itemName', itemClassName)}
          onClick={!isFullyInteractive && isInteractive ? open : undefined}
        />
      )}

      {withMenu && (
        <DropdownMenu
          ref={menuRef}
          isOpen={isMenuOpen && !isLoading}
          menuPositionX={menuPositionX}
          menuPositionY={menuPositionY}
          {...(withPortal && {
            withPortal,
            menuAnchor,
            getTriggerElement,
            getRootElement,
            getMenuElement,
            getLayout,
          })}
          items={items}
          shouldTranslateOptions={shouldTranslateOptions}
          selectedValue={selectedValue}
          buttonClassName={itemClassName}
          onSelect={handleSelect}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}

export default memo(Dropdown);
