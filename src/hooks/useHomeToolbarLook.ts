import createHideCounter from './createHideCounter';

export type HomeToolbarLook = 'field' | 'circle' | 'hidden';

const circleCounter = createHideCounter();
const hiddenCounter = createHideCounter();

export default function useHomeToolbarLook(look?: Exclude<HomeToolbarLook, 'field'>) {
  circleCounter.useHide(look === 'circle');
  hiddenCounter.useHide(look === 'hidden');
}

export function useRequestedHomeToolbarLook(): HomeToolbarLook {
  const isCircle = circleCounter.useIsHidden();
  const isHidden = hiddenCounter.useIsHidden();

  if (isCircle) return 'circle';

  return isHidden ? 'hidden' : 'field';
}
