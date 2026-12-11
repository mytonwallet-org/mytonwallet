import React, {
  memo, useEffect, useRef, useState,
} from '../../lib/teact/teact';

import type { AgentThreadSummaryV2 } from '../../api/agentV2/protocol/types';

import { getCommonGraphemePrefixLength } from '../../util/agent/TextRevealController';
import { stopEvent } from '../../util/domEvents';
import segmentGraphemes from '../../util/segmentGraphemes';

import useFocusAfterAnimation from '../../hooks/useFocusAfterAnimation';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useShowTransition from '../../hooks/useShowTransition';

import Button from '../ui/Button';
import Input from '../ui/Input';
import Modal from '../ui/Modal';

import modalStyles from '../ui/Modal.module.scss';
import styles from './RenameAgentChatModal.module.scss';

interface OwnProps {
  /** The chat being renamed; the modal is open while it is set */
  thread?: AgentThreadSummaryV2;
  onClose: NoneToVoidFunction;
  onSave: (thread: AgentThreadSummaryV2, title: string) => void;
}

// The server's limit for a chat title, in code points
const CHAT_TITLE_MAX_LENGTH = 80;
// The title's count of characters shows once fewer than this many are left
const CHAT_TITLE_COUNTER_THRESHOLD = 20;

function RenameAgentChatModal({ thread, onClose, onSave }: OwnProps) {
  const lang = useLang();
  const isOpen = Boolean(thread);
  const title = thread?.title;
  const inputRef = useRef<HTMLInputElement>();
  const isComposingRef = useRef(false);
  const [value, setValue] = useState(limitChatTitle(title ?? ''));
  const characterCount = countChatTitleCharacters(value);
  const { ref: counterRef, shouldRender: shouldRenderCounter } = useShowTransition<HTMLDivElement>({
    isOpen: characterCount > CHAT_TITLE_MAX_LENGTH - CHAT_TITLE_COUNTER_THRESHOLD,
    withShouldRender: true,
    className: false,
  });

  useEffect(() => {
    if (isOpen) setValue(limitChatTitle(title ?? ''));
  }, [isOpen, title]);

  const handleInput = useLastCallback((nextValue: string) => {
    const input = inputRef.current!;
    const caret = input.selectionEnd ?? nextValue.length;
    const edit = limitChatTitleEdit(value, nextValue, caret);
    // Teact puts the caret back where this leaves it when it writes the title into the field. Nothing moves the caret
    // while an IME composes text, as Teact writes nothing then either: that would take the text from the keyboard.
    if (edit.caret !== caret && !isComposingRef.current) {
      input.setSelectionRange(edit.caret, edit.caret);
    }
    setValue(edit.title);
  });

  const handleCompositionStart = useLastCallback(() => {
    isComposingRef.current = true;
  });

  const handleCompositionEnd = useLastCallback(() => {
    isComposingRef.current = false;
  });

  useFocusAfterAnimation(inputRef, !isOpen);

  const handleSubmit = useLastCallback((e: React.FormEvent | React.UIEvent) => {
    stopEvent(e);
    const trimmed = value.trim();
    if (!thread || !trimmed) return;

    onClose();
    if (trimmed !== title) onSave(thread, trimmed);
  });

  return (
    <Modal isCompact isOpen={isOpen} title={lang('Rename Chat')} onClose={onClose}>
      <form
        action="#"
        onSubmit={handleSubmit}
        onCompositionStart={handleCompositionStart}
        onCompositionEnd={handleCompositionEnd}
      >
        <Input
          ref={inputRef}
          placeholder={lang('Name')}
          value={value}
          enterKeyHint="done"
          onInput={handleInput}
        >
          {shouldRenderCounter && (
            <div ref={counterRef} className={styles.counter}>{`${characterCount}/${CHAT_TITLE_MAX_LENGTH}`}</div>
          )}
        </Input>
        <div className={modalStyles.buttons}>
          <Button className={modalStyles.button} onClick={onClose}>{lang('Cancel')}</Button>
          <Button isPrimary isSubmit isDisabled={!value.trim()} className={modalStyles.button}>
            {lang('Save')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default memo(RenameAgentChatModal);

function limitChatTitle(title: string) {
  return limitChatTitleEdit('', title, title.length).title;
}

/**
 * The title an edit leaves, with the text the edit put in cut to the room that the rest of the title leaves, and the
 * caret after the text kept. The edit's text ends at `caret`, unless what follows the caret is not the end of
 * `previousTitle`; the text that differs from `previousTitle` up to the title's end then counts as the edit's.
 */
function limitChatTitleEdit(previousTitle: string, title: string, caret: number) {
  if (countChatTitleCharacters(title) <= CHAT_TITLE_MAX_LENGTH) return { title, caret };

  const editEnd = previousTitle.endsWith(title.slice(caret)) ? caret : title.length;
  const suffix = title.slice(editEnd);
  // The text kept before the edit is told apart by code points, so a mark that joins the character before it, such as
  // a skin tone, is the edit's own and never takes that character with it when it does not fit
  const characters = Array.from(title.slice(0, editEnd));
  const prefixLength = getCommonGraphemePrefixLength(
    Array.from(previousTitle.slice(0, previousTitle.length - suffix.length)), characters,
  );
  const prefix = characters.slice(0, prefixLength).join('');
  // The edit's text is cut between the characters that show, so an emoji of several code points, such as a family or a
  // flag, is kept whole or not at all
  const insertedCharacters = segmentGraphemes(title.slice(prefix.length, editEnd));
  const inserted = insertedCharacters.slice(0, countFittingCharacters(prefix, insertedCharacters, suffix)).join('');

  return { title: `${prefix}${inserted}${suffix}`, caret: prefix.length + inserted.length };
}

// How many of `characters`, taken from their start, fit between `prefix` and `suffix` in a title
function countFittingCharacters(prefix: string, characters: string[], suffix: string) {
  // A character put in never lowers the title's count, so the most that fit are found by halving
  let low = 0;
  let high = characters.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const title = `${prefix}${characters.slice(0, middle).join('')}${suffix}`;
    if (countChatTitleCharacters(title) <= CHAT_TITLE_MAX_LENGTH) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }

  return low;
}

// The characters of the title as it is saved, without the spaces around it
function countChatTitleCharacters(title: string) {
  return Array.from(title.trim()).length;
}
