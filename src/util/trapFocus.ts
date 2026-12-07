import captureKeyboardListeners from './captureKeyboardListeners';

const FOCUSABLE_SELECTOR = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

// Tab goes only to the latest trap, so a dialog opened over a modal keeps the focus
export default function trapFocus(element: HTMLElement) {
  function handleTab(e: KeyboardEvent) {
    e.preventDefault();

    const focusableElements = Array.from(element.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      .filter(getIsFocusable);
    if (!focusableElements.length) {
      return;
    }

    const currentFocusedIndex = focusableElements.findIndex((em) => em.isSameNode(document.activeElement));
    let newFocusedIndex = 0;
    if (currentFocusedIndex >= 0) {
      if (e.shiftKey) {
        newFocusedIndex = currentFocusedIndex > 0
          ? currentFocusedIndex - 1
          : focusableElements.length - 1;
      } else {
        newFocusedIndex = currentFocusedIndex < focusableElements.length - 1
          ? currentFocusedIndex + 1
          : 0;
      }
    }

    focusableElements[newFocusedIndex].focus();
  }

  return captureKeyboardListeners({ onTab: handleTab });
}

// An element that is hidden, such as one on an inactive slide, disabled or inert cannot take the focus
function getIsFocusable(element: HTMLElement) {
  return !element.matches(':disabled') && !element.closest('[inert]') && element.getClientRects().length > 0;
}
