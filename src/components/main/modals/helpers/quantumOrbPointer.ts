import type { OrbScene } from './quantumOrbPhysics';

import { requestMutation } from '../../../../lib/fasterdom/fasterdom';
import { clamp } from '../../../../util/math';
import {
  DRAG, OVERLOAD, ROTATE, TAP,
} from './quantumOrbConfig';
import {
  getIsOrbOverloading, releaseOrbPress, rotateOrb, startOrbOverload,
} from './quantumOrbPhysics';

/** The element that takes the pointer and the canvas of the scene it feeds */
export interface OrbPointerTarget {
  /** The element that takes the pointer; the canvas itself does not */
  surface: HTMLElement;
  canvas: HTMLCanvasElement;
  /** Canvas size, CSS pixels */
  size: { width: number; height: number };
  /** The orb's center on the canvas, CSS pixels */
  center: { x: number; y: number };
}

const MIN_ROTATE_SECONDS = 0.008;
const SPIN_SMOOTHING = 0.5;
const FLASH_AFTER_PULL = 12;

/** Feeds the pointer into the scene and returns the function that stops listening */
export function listenToOrbPointer({
  surface, canvas, size, center,
}: OrbPointerTarget, scene: OrbScene) {
  let rect: DOMRect | undefined;
  let cursor = '';

  function forgetRect() {
    rect = undefined;
  }

  // The canvas is measured once per gesture and after a scroll or a resize, not in every event
  function getScenePoint(clientX: number, clientY: number) {
    rect ??= canvas.getBoundingClientRect();

    return {
      x: (clientX - rect.left) * size.width / Math.max(1, rect.width) - center.x,
      y: (clientY - rect.top) * size.height / Math.max(1, rect.height) - center.y,
    };
  }

  function getIsOnBlob(point: { x: number; y: number }) {
    return Math.hypot(point.x - scene.blob.x, point.y - scene.blob.y) < DRAG.hitRadius;
  }

  function setCursor(nextCursor: string) {
    if (nextCursor === cursor) return;

    cursor = nextCursor;
    requestMutation(() => {
      surface.style.cursor = cursor;
    });
  }

  function endPress() {
    releaseOrbPress(scene);
    setCursor('');
  }

  function movePointer(e: PointerEvent) {
    const point = getScenePoint(e.clientX, e.clientY);
    scene.pointer.x = point.x;
    scene.pointer.y = point.y;
    scene.pointer.isOn = true;

    return point;
  }

  function handlePointerDown(e: PointerEvent) {
    if (!e.isPrimary) return;

    forgetRect();
    const point = movePointer(e);
    if (getIsOrbOverloading(scene)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    scene.press = {
      pointerId: e.pointerId,
      isOnBlob: getIsOnBlob(point),
      startX: e.clientX,
      startY: e.clientY,
      startTime: e.timeStamp,
      lastX: e.clientX,
      lastY: e.clientY,
      lastTime: e.timeStamp,
    };
    // The gesture goes on after the pointer leaves the surface
    surface.setPointerCapture(e.pointerId);
    if (scene.press.isOnBlob) setCursor('grabbing');
  }

  function handlePointerMove(e: PointerEvent) {
    if (!e.isPrimary) return;

    const point = movePointer(e);
    const { blob } = scene;
    // The release of the button was lost
    if (scene.press && e.pointerType === 'mouse' && e.buttons === 0) endPress();
    const press = scene.press?.pointerId === e.pointerId ? scene.press : undefined;
    if (!press) {
      if (!scene.press) setCursor(getIsOnBlob(point) ? 'grab' : '');
      return;
    }

    if (!press.isOnBlob) {
      turnScene(press.lastX, press.lastY, press.lastTime, e);
      press.lastX = e.clientX;
      press.lastY = e.clientY;
      press.lastTime = e.timeStamp;
      setCursor('grabbing');
      return;
    }

    const distance = Math.hypot(e.clientX - press.startX, e.clientY - press.startY);
    if (!blob.isDragged && distance > DRAG.startDistance) {
      blob.isDragged = true;
      blob.grabX = point.x - blob.x;
      blob.grabY = point.y - blob.y;
      setCursor('grabbing');
    }
    if (blob.isDragged) {
      blob.targetX = point.x - blob.grabX;
      blob.targetY = point.y - blob.grabY;
    }
  }

  function turnScene(lastX: number, lastY: number, lastTime: number, e: PointerEvent) {
    const elapsed = Math.max(MIN_ROTATE_SECONDS, (e.timeStamp - lastTime) / 1000);
    const yaw = (e.clientX - lastX) * ROTATE.perPixel;
    const pitch = (e.clientY - lastY) * ROTATE.perPixel;
    const { spin } = scene;
    rotateOrb(scene, yaw, pitch);
    spin.yaw += (clamp(yaw / elapsed, -ROTATE.maxSpeed, ROTATE.maxSpeed) - spin.yaw) * SPIN_SMOOTHING;
    spin.pitch += (clamp(pitch / elapsed, -ROTATE.maxSpeed, ROTATE.maxSpeed) - spin.pitch) * SPIN_SMOOTHING;
  }

  function handlePointerUp(e: PointerEvent) {
    if (!e.isPrimary) return;

    if (e.pointerType !== 'mouse') scene.pointer.isOn = false;
    const { blob, press } = scene;
    if (!press || e.pointerId !== press.pointerId) return;

    const distance = Math.hypot(e.clientX - press.startX, e.clientY - press.startY);
    const isQuick = e.timeStamp - press.startTime < TAP.maxDuration;
    const wasDragged = blob.isDragged;
    endPress();
    if (wasDragged) {
      releaseBlob();
    } else if (distance < TAP.maxDistance && isQuick) {
      tap(getScenePoint(e.clientX, e.clientY), press.isOnBlob);
    }
  }

  function releaseBlob() {
    const { blob } = scene;
    if (Math.hypot(blob.x, blob.y) > FLASH_AFTER_PULL) scene.flashAge = 0;
    const speed = Math.hypot(blob.vx, blob.vy);
    if (speed > DRAG.maxSpeed) {
      blob.vx *= DRAG.maxSpeed / speed;
      blob.vy *= DRAG.maxSpeed / speed;
    }
  }

  function tap(point: { x: number; y: number }, isOnBlob: boolean) {
    const { blob, tapTimes } = scene;
    scene.tap.x = point.x;
    scene.tap.y = point.y;
    scene.tap.age = 0;

    // A tap beside the sphere kicks it towards the tap
    if (!isOnBlob) {
      const offsetX = point.x - blob.x;
      const offsetY = point.y - blob.y;
      const distance = Math.max(1, Math.hypot(offsetX, offsetY));
      const kick = TAP.kick / (1 + distance / TAP.kickFalloff);
      blob.vx += offsetX / distance * kick;
      blob.vy += offsetY / distance * kick;
      return;
    }

    // A tap on the sphere flashes it, excites the orbits and counts towards the overload
    scene.flashAge = 0;
    scene.exciteAge = 0;
    const now = performance.now();
    tapTimes.push(now);
    while (tapTimes.length && now - tapTimes[0] > OVERLOAD.tapWindow) tapTimes.shift();
    if (tapTimes.length >= OVERLOAD.taps && !getIsOrbOverloading(scene)) startOrbOverload(scene);
  }

  function handlePointerCancel() {
    scene.pointer.isOn = false;
    endPress();
  }

  function handlePointerLeave() {
    if (!scene.press) scene.pointer.isOn = false;
  }

  // A touch that starts on the sphere grabs it; any other one is left to the browser, which scrolls vertically
  function handleTouchStart(e: TouchEvent) {
    const touch = e.touches[0];
    if (e.touches.length !== 1 || getIsOrbOverloading(scene)) return;

    if (getIsOnBlob(getScenePoint(touch.clientX, touch.clientY)) && e.cancelable) e.preventDefault();
  }

  function handleContextMenu(e: Event) {
    e.preventDefault();
  }

  surface.addEventListener('pointerdown', handlePointerDown);
  surface.addEventListener('pointermove', handlePointerMove);
  surface.addEventListener('pointerup', handlePointerUp);
  surface.addEventListener('pointercancel', handlePointerCancel);
  surface.addEventListener('lostpointercapture', endPress);
  surface.addEventListener('pointerenter', forgetRect);
  surface.addEventListener('pointerleave', handlePointerLeave);
  surface.addEventListener('touchstart', handleTouchStart, { passive: false });
  surface.addEventListener('contextmenu', handleContextMenu);
  window.addEventListener('resize', forgetRect);
  // Scroll events do not bubble, so the scroll of the screen that holds the orb is caught on its way down
  window.addEventListener('scroll', forgetRect, { capture: true, passive: true });

  return () => {
    surface.removeEventListener('pointerdown', handlePointerDown);
    surface.removeEventListener('pointermove', handlePointerMove);
    surface.removeEventListener('pointerup', handlePointerUp);
    surface.removeEventListener('pointercancel', handlePointerCancel);
    surface.removeEventListener('lostpointercapture', endPress);
    surface.removeEventListener('pointerenter', forgetRect);
    surface.removeEventListener('pointerleave', handlePointerLeave);
    surface.removeEventListener('touchstart', handleTouchStart);
    surface.removeEventListener('contextmenu', handleContextMenu);
    window.removeEventListener('resize', forgetRect);
    window.removeEventListener('scroll', forgetRect, { capture: true });
    releaseOrbPress(scene);
  };
}
