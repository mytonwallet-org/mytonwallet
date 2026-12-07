import React, { memo } from '../../lib/teact/teact';

import type { SearchDictationProps } from './SearchDictation';

import { createChunkLoader } from '../../util/chunkLoading';

import useChunk from '../../hooks/useChunk';

const loadSearchDictation = createChunkLoader(() => import('./SearchDictation').then((module) => module.default));

// A request made before the chunk arrives starts the recording once it is rendered
function SearchDictationAsync(props: SearchDictationProps) {
  // On a failed load the field keeps its microphone; opening the search again retries the load
  const SearchDictation = useChunk(loadSearchDictation, true);

  return SearchDictation && <SearchDictation {...props} />;
}

export default memo(SearchDictationAsync);
