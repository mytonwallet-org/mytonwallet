/** The part of the list's box that shows its content, between the header and the field */
export default function getVisibleBounds(container: HTMLElement) {
  const style = getComputedStyle(container);
  const rect = container.getBoundingClientRect();
  return {
    top: rect.top + (parseFloat(style.paddingTop) || 0),
    bottom: rect.bottom - (parseFloat(style.paddingBottom) || 0),
  };
}
