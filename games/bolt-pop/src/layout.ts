import { CANVAS_WIDTH, LAYOUT, type Vec2 } from './types';

/**
 * Shared exact coordinate helpers for collector boxes, next-box preview, and dock slots
 * so flight trajectories and Canvas rendering align to the pixel.
 */
export function getBoxRect(slotIndex: number): { x: number; y: number; w: number; h: number } {
  const gap = 12;
  const startX = 20; // Leaves generous right column (x: 356..438) for prominent "下一箱" preview
  return {
    x: startX + slotIndex * (LAYOUT.boxWidth + gap),
    y: LAYOUT.boxesY - LAYOUT.boxHeight / 2,
    w: LAYOUT.boxWidth,
    h: LAYOUT.boxHeight,
  };
}

export function getBoxHolePos(slotIndex: number, holeIndex: number): Vec2 {
  const rect = getBoxRect(slotIndex);
  const padX = 27;
  const usableW = rect.w - padX * 2;
  const step = usableW / (LAYOUT.boxSlots - 1);
  return {
    x: rect.x + padX + holeIndex * step,
    y: rect.y + rect.h * 0.56,
  };
}

export function getQueuePreviewPos(index: number): Vec2 {
  if (index === 0) {
    return {
      x: CANVAS_WIDTH - 46,
      y: LAYOUT.boxesY - 2,
    };
  }
  return {
    x: CANVAS_WIDTH - 46,
    y: LAYOUT.boxesY + 26 + (index - 1) * 18,
  };
}

export function getDockHolePos(index: number, totalSlots: number): Vec2 {
  const spacing = totalSlots > 5 ? 56 : 64;
  const totalW = (totalSlots - 1) * spacing;
  const startX = CANVAS_WIDTH / 2 - totalW / 2;
  return {
    x: startX + index * spacing,
    y: LAYOUT.dockY,
  };
}

export const SCREW_RADIUS = 17;
export const SCREW_HIT_RADIUS = 26;
