import type { ElementRef } from '../../../../lib/teact/teact';
import React, { memo, useRef } from '../../../../lib/teact/teact';

import type { SearchAutocomplete } from '../../../search/types';

import buildClassName from '../../../../util/buildClassName';
import { stopEvent } from '../../../../util/domEvents';
import getTestId from '../../../../util/getTestId';
import { normalizeSearchText } from '../../../../util/search/searchEngine';
import { SWIPE_DISABLED_CLASS_NAME } from '../../../../util/swipeController';

import useFlag from '../../../../hooks/useFlag';
import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';
import useShowTransition from '../../../../hooks/useShowTransition';
import useSearchDictationRequest from '../../../search/hooks/useSearchDictationRequest';

import SearchDictationAsync from '../../../search/SearchDictationAsync';
import Button from '../../../ui/Button';
import Spinner from '../../../ui/Spinner';

import styles from './HomeSearchField.module.scss';

interface OwnProps {
  ref?: ElementRef<HTMLDivElement>;
  inputRef: ElementRef<HTMLInputElement>;
  /** The icon and the input, which move with the start edge of the field */
  startContentRef?: ElementRef<HTMLDivElement>;
  /** The clear button or the spinner in its place, which move with the end edge of the field */
  clearAreaRef?: ElementRef<HTMLDivElement>;
  microphoneRef?: ElementRef<HTMLElement>;
  placeholder: string;
  value: string;
  autocomplete?: SearchAutocomplete;
  /** The id of the list of results that the field controls while the search is open */
  resultsId: string;
  /** The id of the row selected with the arrows, while the focus stays in the field */
  selectedResultId?: string;
  isSearchOpen: boolean;
  isCollapsed?: boolean;
  /** A spinner stands in place of the clear button */
  isLoading?: boolean;
  className?: string;
  onChange: (value: string) => void;
  onFocus: NoneToVoidFunction;
}

const CARET_MOVING_KEYS = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown',
]);

function HomeSearchField({
  ref,
  inputRef,
  startContentRef,
  clearAreaRef,
  microphoneRef,
  placeholder,
  value,
  autocomplete,
  resultsId,
  selectedResultId,
  isSearchOpen,
  isCollapsed,
  isLoading,
  className,
  onChange,
  onFocus,
}: OwnProps) {
  const lang = useLang();
  const ownFieldRef = useRef<HTMLDivElement>();
  const fieldRef = ref || ownFieldRef;
  const hasValue = Boolean(value);

  const {
    isAvailable: isDictationAvailable,
    isStartRequested: isDictationRequested,
    requestStart: requestDictation,
    startPress,
    hold,
    isOverCancel,
    getDrag,
    clearStartRequest: clearDictationRequest,
  } = useSearchDictationRequest(isSearchOpen, fieldRef);
  const microphoneButtonRef = useRef<HTMLButtonElement>();
  const isMicrophoneOpen = !hasValue && isDictationAvailable && !isCollapsed;

  // The clear button and the microphone stand in one spot and cross-fade, as in the system's search fields
  const { ref: clearAreaElementRef, shouldRender: shouldRenderClearArea } = useShowTransition<HTMLDivElement>({
    ref: clearAreaRef, isOpen: hasValue, withShouldRender: true, noMountTransition: true,
  });
  const { shouldRender: shouldRenderMicrophone } = useShowTransition({
    ref: microphoneButtonRef,
    isOpen: isMicrophoneOpen,
    withShouldRender: true,
    noMountTransition: true,
  });
  const isEndSlotHidden = !shouldRenderClearArea && !shouldRenderMicrophone;

  const handleMicrophoneClick = useLastCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (e.detail === 0) requestDictation();
  });

  // The icons are part of the field, so a click on them opens the search as well
  const handleClick = useLastCallback(() => {
    inputRef.current!.focus();
  });

  // As on iOS, the completion follows typing at the end of the text. A deletion or a move of the caret hides it until
  // the next typed character.
  const [isAutocompleteAllowed, allowAutocomplete, disallowAutocomplete] = useFlag();
  // A character the completion does not continue keeps its last rest until a completion of the new text arrives:
  // while the typing outruns the search, completions of intermediate texts arrive, and one that does not match the
  // text yet does not decide that none will. The rest stays attached to the query it was cut from, which the typed
  // text still starts with while it only grows.
  const shownRestRef = useRef<{ query: string; rest: string }>();
  const matchedRest = isAutocompleteAllowed && autocomplete ? getAutocompleteRest(value, autocomplete) : undefined;
  if (matchedRest !== undefined) shownRestRef.current = { query: autocomplete!.query, rest: matchedRest };
  const shownRest = shownRestRef.current;
  const autocompleteRest = matchedRest ?? (
    isAutocompleteAllowed && autocomplete && shownRest && value.startsWith(shownRest.query)
      ? shownRest.rest
      : undefined
  );
  const isAutocompleteShown = autocompleteRest !== undefined;

  // A deletion removes the character alone: the completion is a ghost drawn over the field, and any deletion hides it
  // in the change handler
  const handleInputChange = useLastCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const { value: newValue, selectionStart } = e.currentTarget;
    if (newValue.length > value.length && selectionStart === newValue.length) {
      allowAutocomplete();
    } else {
      disallowAutocomplete();
    }

    onChange(newValue);
  });

  const handleInputKeyDown = useLastCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (CARET_MOVING_KEYS.has(e.key)) disallowAutocomplete();
  });

  const handleClearClick = useLastCallback(() => {
    onChange('');
  });

  function renderAutocomplete(rest: string, { label, isAgent }: SearchAutocomplete) {
    return (
      <div className={styles.autocomplete} aria-hidden>
        <span className={styles.autocompleteTypedText}>{value}</span>
        <span className={buildClassName(styles.autocompleteTail, isAgent && styles.agentAutocompleteTail)}>
          {rest}
          <span className={buildClassName(styles.autocompleteLabel, isAgent && styles.agentAutocompleteLabel)}>
            {` — ${label}`}
          </span>
        </span>
      </div>
    );
  }

  return (
    <div
      ref={fieldRef}
      className={buildClassName(styles.root, isCollapsed && styles.collapsed, className)}
      onClick={handleClick}
    >
      <div ref={startContentRef} className={styles.startContent}>
        <i className={buildClassName('icon-search', styles.icon, styles.enlargedIcon)} aria-hidden />
        <div className={styles.inputArea}>
          <input
            ref={inputRef}
            data-testid={getTestId('home_search_input')}
            className={buildClassName(styles.input, isAutocompleteShown && styles.inputWithAutocomplete)}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isSearchOpen}
            aria-controls={isSearchOpen ? resultsId : undefined}
            aria-activedescendant={selectedResultId}
            value={value}
            placeholder={placeholder}
            autoComplete="off"
            autoCorrect={false}
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="search"
            onChange={handleInputChange}
            onKeyDown={handleInputKeyDown}
            onMouseDown={disallowAutocomplete}
            onSelect={disallowAutocomplete}
            onFocus={onFocus}
          />
          {isAutocompleteShown && renderAutocomplete(autocompleteRest, autocomplete!)}
        </div>
      </div>
      {/* Hidden rather than unmounted, so a button that appears while the toolbar slides it starts in its place */}
      <div className={buildClassName(styles.endSlot, isEndSlotHidden && styles.hidden)}>
        {/* A closed clear area takes no touches by its styles, and assistive technology skips it while it fades */}
        <div ref={clearAreaElementRef} className={styles.clearArea} aria-hidden={!hasValue}>
          {hasValue && isLoading ? (
            <Spinner className={styles.spinner} />
          ) : (
            <Button
              isSimple
              className={buildClassName(styles.iconButton, styles.clearButton)}
              ariaLabel={lang('Clear')}
              tabIndex={-1}
              // Keeps the focus in the input, so the keyboard stays open while the text is cleared
              onMouseDown={stopEvent}
              onClick={handleClearClick}
            >
              <i className={buildClassName('icon-close-filled', styles.icon)} aria-hidden />
            </Button>
          )}
        </div>
        <button
          ref={microphoneButtonRef}
          type="button"
          className={buildClassName(styles.iconButton, styles.microphoneButton, SWIPE_DISABLED_CLASS_NAME)}
          aria-label={lang('$agent_dictation_start')}
          aria-hidden={!isMicrophoneOpen}
          tabIndex={isMicrophoneOpen ? undefined : -1}
          onPointerDown={startPress}
          onContextMenu={stopEvent}
          onClick={handleMicrophoneClick}
        >
          <i
            ref={microphoneRef}
            className={buildClassName('icon-microphone', styles.icon, styles.enlargedIcon)}
            aria-hidden
          />
        </button>
      </div>
      {isDictationAvailable && isSearchOpen && (
        <SearchDictationAsync
          hold={hold}
          isOverCancel={isOverCancel}
          getDrag={getDrag}
          fieldRef={fieldRef}
          isStartRequested={isDictationRequested}
          inputRef={inputRef}
          onStart={clearDictationRequest}
          onTranscript={onChange}
        />
      )}
    </div>
  );
}

export default memo(HomeSearchField);

// The results catch up with the typing after a pause, and until then the completion of the earlier text stays while
// the characters typed since then continue it
function getAutocompleteRest(value: string, { query, rest }: SearchAutocomplete) {
  if (!value.startsWith(query)) return undefined;

  const typedRest = value.slice(query.length);
  if (normalizeSearchText(rest.slice(0, typedRest.length)) !== normalizeSearchText(typedRest)) return undefined;

  return rest.slice(typedRest.length);
}
