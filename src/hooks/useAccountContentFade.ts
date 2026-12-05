import { useEffect, useLayoutEffect, useRef } from '../lib/teact/teact';
import { addCallback } from '../lib/teact/teactn';

import type { GlobalState } from '../global/types';

import { ANIMATION_LEVEL_MIN } from '../config';
import { requestForcedReflow } from '../lib/fasterdom/fasterdom';
import { selectCurrentAccountId, selectIsCurrentWalletLoading } from '../global/selectors';
import {
  alignAccountContent,
  captureAccountContent,
  playAccountContentTransition,
  registerAccountContent,
} from '../util/accountContentTransition';
import safeExec from '../util/safeExec';
import { useMediaQuery } from './useMediaQuery';

let lastContentKey: string | undefined;

// Teact patches the DOM in a later frame, so the previous account and its palette are still on screen here.
// `safeExec` keeps a failed snapshot from stopping the other global callbacks.
addCallback((global: GlobalState) => {
  const contentKey = getAccountContentKey(selectCurrentAccountId(global), selectIsCurrentWalletLoading(global));
  if (contentKey === lastContentKey) return;

  lastContentKey = contentKey;
  if (global.settings.animationLevel !== ANIMATION_LEVEL_MIN) safeExec(captureAccountContent);
});

/** The content of the wallet screen changes with the account and once more when the wallet skeleton gives way */
export function getAccountContentKey(accountId?: string, isWalletLoading?: boolean) {
  return `${accountId}:${Boolean(isWalletLoading)}`;
}

/**
 * Crossfades a frozen copy of the previous content over the live region, so the region does not remount.
 * `contentKey` comes from `getAccountContentKey`. Every region takes it, as the crossfade starts only once each
 * captured region plays.
 */
export default function useAccountContentFade(contentKey?: string, isDisabled = false) {
  const ref = useRef<HTMLDivElement>();
  const registered = useRef<HTMLElement>();
  const unregister = useRef<NoneToVoidFunction>();
  const hasReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  useLayoutEffect(() => {
    const node = isDisabled || hasReducedMotion ? undefined : ref.current;
    if (registered.current === node) return;

    unregister.current?.();
    registered.current = node;
    unregister.current = node ? registerAccountContent(node) : undefined;
  });

  useLayoutEffect(() => () => unregister.current?.(), []);

  // `useEffect` runs a frame after the new account is painted, which is too late to align the outgoing view
  useLayoutEffect(() => {
    const node = ref.current;

    if (node) requestForcedReflow(() => alignAccountContent(node));
  }, [contentKey]);

  useEffect(() => {
    if (ref.current) playAccountContentTransition(ref.current);
  }, [contentKey]);

  return ref;
}
