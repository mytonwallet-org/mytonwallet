import React, { memo } from '../../lib/teact/teact';

import type { SearchEmptySection, SearchEmptySectionMode } from '../../global/types';
import type { SearchSectionEmptyMode } from './types';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../ui/Button';

import styles from './SearchModeSwitch.module.scss';

interface OwnProps {
  emptyMode: SearchSectionEmptyMode;
  onChange: (section: SearchEmptySection, mode: SearchEmptySectionMode) => void;
}

/**
 * `Recent · Suggest` or `Recent · Trending` at the end of a section header. The mode shown is gray, and the other one
 * is a button that switches to it. A section with a single mode only names it, and one without modes shows nothing.
 */
function SearchModeSwitch({ emptyMode: { section, mode, modes }, onChange }: OwnProps) {
  const lang = useLang();

  const handleSwitch = useLastCallback(() => {
    onChange(section, mode === 'recent' ? 'suggested' : 'recent');
  });

  function renderMode(itemMode: SearchEmptySectionMode) {
    const label = lang(getModeLabelKey(section, itemMode));
    if (itemMode === mode) return <span className={styles.label}>{label}</span>;

    return (
      <Button isSimple isText className={styles.button} onClick={handleSwitch}>
        {label}
      </Button>
    );
  }

  if (!modes.length) return undefined;
  if (modes.length === 1) return renderMode(mode);

  return (
    <div role="group" aria-label={lang('$universal_search_switch_section_contents')} className={styles.root}>
      {renderMode('recent')}
      <span className={styles.label} aria-hidden>·</span>
      {renderMode('suggested')}
    </div>
  );
}

export default memo(SearchModeSwitch);

function getModeLabelKey(section: SearchEmptySection, mode: SearchEmptySectionMode) {
  if (mode === 'recent') return '$universal_search_recent';

  return section === 'chats' ? 'Suggest' : 'Trending';
}
