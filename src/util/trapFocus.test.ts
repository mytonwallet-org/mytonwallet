import trapFocus from './trapFocus';

describe('trapFocus', () => {
  beforeEach(() => {
    // The test DOM has no layout, so an element is laid out unless it is inside a hidden one, as in a browser
    jest.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function getClientRects(this: HTMLElement) {
      return (this.closest('[hidden]') ? [] : [{}]) as unknown as DOMRectList;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('moves the focus through the dialog opened over a modal', () => {
    const modal = renderDialog(['Modal']);
    const dialog = renderDialog(['Terms', 'Continue']);
    const releaseModal = trapFocus(modal);
    const releaseDialog = trapFocus(dialog);

    pressTab();
    pressTab();

    expect(document.activeElement?.textContent).toBe('Continue');

    releaseDialog();
    releaseModal();
  });

  it('returns Tab to the modal once the dialog over it closes', () => {
    const modal = renderDialog(['Modal']);
    const dialog = renderDialog(['Terms', 'Continue']);
    const releaseModal = trapFocus(modal);
    trapFocus(dialog)();

    pressTab();

    expect(document.activeElement?.textContent).toBe('Modal');

    releaseModal();
  });

  it('skips the buttons that are hidden or disabled', () => {
    const modal = renderDialog(['Back', 'Hidden', 'Disabled', 'Search']);
    const [back, hidden, disabled] = Array.from(modal.querySelectorAll('button'));
    hidden.hidden = true;
    disabled.disabled = true;
    const release = trapFocus(modal);
    back.focus();

    pressTab();

    expect(document.activeElement?.textContent).toBe('Search');

    release();
  });

  it('moves the focus past the buttons of an inert slide', () => {
    const modal = renderDialog(['Continue']);
    const outgoingSlide = renderDialog(['Ledger']);
    outgoingSlide.setAttribute('inert', '');
    modal.prepend(outgoingSlide);
    const releaseModal = trapFocus(modal);

    pressTab();

    expect(document.activeElement?.textContent).toBe('Continue');

    releaseModal();
  });
});

function renderDialog(labels: string[]) {
  const element = document.createElement('div');

  labels.forEach((label) => {
    const button = document.createElement('button');
    button.textContent = label;
    element.appendChild(button);
  });

  document.body.appendChild(element);

  return element;
}

function pressTab() {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
}
