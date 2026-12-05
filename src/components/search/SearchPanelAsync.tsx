import type { ElementRef } from '../../lib/teact/teact';
import React, { memo } from '../../lib/teact/teact';

import type { SearchAutocomplete } from './types';

import { createChunkLoader } from '../../util/chunkLoading';
import { getUiAddon } from '../../addons';

import useChunk from '../../hooks/useChunk';

interface OwnProps {
  ref?: ElementRef<HTMLDivElement>;
  /** The search finds the items of the addon alone */
  isAddonSearch?: boolean;
  query: string;
  inputRef: ElementRef<HTMLInputElement>;
  resultsId: string;
  className?: string;
  onLoadingChange: (isLoading: boolean) => void;
  onAutocompleteChange: (autocomplete?: SearchAutocomplete) => void;
  onSelectedResultIdChange: (id?: string) => void;
}

/** How long the search takes to open and to close: the panel fades, and the toolbar swaps its capsules */
export const SEARCH_TRANSITION_DURATION_MS = 250;

const loadSearchPanel = createChunkLoader(() => import('./SearchPanel').then((module) => module.default));

function SearchPanelAsync({
  ref,
  isAddonSearch,
  query,
  inputRef,
  resultsId,
  className,
  onLoadingChange,
  onAutocompleteChange,
  onSelectedResultIdChange,
}: OwnProps) {
  // On a failed load the panel stays empty; opening the search again retries the load
  const SearchPanel = useChunk(loadSearchPanel, !isAddonSearch);
  const AddonPanel = getUiAddon()?.search?.Panel;

  // The frame is painted at once, and the results fill it when their chunk arrives
  return (
    <div ref={ref} className={className}>
      {isAddonSearch ? AddonPanel && (
        <AddonPanel text={query} inputRef={inputRef} resultsId={resultsId} />
      ) : SearchPanel && (
        <SearchPanel
          query={query}
          inputRef={inputRef}
          resultsId={resultsId}
          onLoadingChange={onLoadingChange}
          onAutocompleteChange={onAutocompleteChange}
          onSelectedResultIdChange={onSelectedResultIdChange}
        />
      )}
    </div>
  );
}

export default memo(SearchPanelAsync);
