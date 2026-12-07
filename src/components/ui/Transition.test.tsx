import React, { useLayoutEffect, useRef } from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import { pause } from '../../util/schedulers';

import Transition from './Transition';

// Teact renders a change on the next frame
const RENDER_DELAY_MS = 50;
// jsdom plays no CSS animations, so a slide animation ends by its fallback
const ANIMATION_END_FALLBACK_MS = 1000;

describe('Transition', () => {
  let root: HTMLDivElement;

  async function render(isInert: boolean) {
    TeactDOM.render(
      <Transition name="fade" activeKey={0} isInert={isInert}>
        <button type="button">Slide</button>
      </Transition>,
      root,
    );
    await pause(RENDER_DELAY_MS);
  }

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('makes its slides inert while another layer covers them', async () => {
    await render(true);
    const container = root.querySelector<HTMLElement>('.Transition')!;
    expect(container.inert).toBe(true);

    await render(false);
    expect(container.inert).toBe(false);
  });

  it('makes the outgoing slide inert until its animation ends', async () => {
    async function renderSlide(activeKey: number) {
      TeactDOM.render(
        <Transition name="fade" activeKey={activeKey}>
          <button type="button">{`Slide ${activeKey}`}</button>
        </Transition>,
        root,
      );
      await pause(RENDER_DELAY_MS);
    }

    await renderSlide(0);
    await renderSlide(1);
    const [outgoingSlide, incomingSlide] = Array.from(root.querySelector('.Transition')!.children) as HTMLElement[];
    expect(outgoingSlide.inert).toBe(true);
    expect(incomingSlide.inert).toBeFalsy();

    await pause(ANIMATION_END_FALLBACK_MS + RENDER_DELAY_MS);
    expect(outgoingSlide.inert).toBe(false);
  });

  it('keeps a slide inert after the animation when the slide makes itself inert', async () => {
    async function renderScreens(activeKey: number) {
      TeactDOM.render(
        <Transition name="fade" activeKey={activeKey} renderCount={2}>
          {(isActive: boolean) => <div inert={!isActive}>Screen</div>}
        </Transition>,
        root,
      );
      await pause(RENDER_DELAY_MS);
    }

    await renderScreens(0);
    await renderScreens(1);
    await pause(ANIMATION_END_FALLBACK_MS + RENDER_DELAY_MS);

    const outgoingScreen = root.querySelector('.Transition')!.firstElementChild as HTMLElement;
    expect(outgoingScreen.inert).toBe(true);
  });

  it('gives a wrapped slide its classes before the content runs its layout effects', () => {
    const foundStates: boolean[] = [];

    function Content() {
      const ref = useRef<HTMLDivElement>();
      useLayoutEffect(() => {
        foundStates.push(Boolean(ref.current!.closest('.slide-content')));
      }, []);

      return <div ref={ref}>Activity</div>;
    }

    TeactDOM.render(
      <Transition name="semiFade" activeKey={0} slideClassName="slide-content">
        <Content key={0} />
      </Transition>,
      root,
    );

    expect(foundStates).toEqual([true]);
  });

  it('takes a class off a wrapped slide once the transition stops passing it', async () => {
    async function renderWithSlideClass(slideClassName: string) {
      TeactDOM.render(
        <Transition name="semiFade" activeKey={0} slideClassName={slideClassName}>
          <div>Activity</div>
        </Transition>,
        root,
      );
      await pause(RENDER_DELAY_MS);
    }

    await renderWithSlideClass('slide-reorder');
    await renderWithSlideClass('slide-content');

    const slide = root.querySelector('.Transition')!.firstElementChild!;
    expect(slide.classList.contains('slide-reorder')).toBe(false);
    expect(slide.classList.contains('slide-content')).toBe(true);
  });
});
