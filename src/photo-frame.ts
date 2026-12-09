import type { PhotoCrop } from "./catalog-draft";
import { subjectCrop } from "./cutout-share";

/*
 * Photo frames that take the photo's own background (LH-IP02-S03). A picture taken against a plain wall or table is framed in that same
 * colour, so the frame and the picture read as one; a busy picture keeps the neutral frame. A cleaned picture (background removed) is
 * flattened onto the stone colour for its thumbnails (item-photo.ts), so that colour along the edge means a cut-out, which then stands
 * on a pedestal. Browser only: it reads pixels the page already has, and stores and sends nothing.
 */

/** The picture is drawn this small to read its edge: a few hundred pixels, however large it is. */
const SIZE = 24;
/** The largest spread of a colour channel along the edge that still reads as one colour. */
const UNIFORM = 12;
/**
 * The stone a cut-out's thumbnail is flattened onto (item-photo.ts STAGE), how far JPEG compression may move it, and how even that edge is.
 * A photo merely taken against a wall of a similar shade is lit unevenly, so it stays a framed photo rather than standing on a pedestal.
 */
const STAGE = [0xe8, 0xe3, 0xdd] as const;
const STAGE_TOLERANCE = 4;
const STAGE_SPREAD = 3;
let canvas: HTMLCanvasElement | null = null;

export type Backdrop = { colour: string; cutout: boolean };

/** The colour along a picture's edge when it is one colour, and whether it is the cut-out stone; null for a busy, clear or unreadable edge. */
export function backdropOf(image: CanvasImageSource): Backdrop | null {
  try {
    canvas ??= document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.clearRect(0, 0, SIZE, SIZE);
    context.drawImage(image, 0, 0, SIZE, SIZE);
    const pixels = context.getImageData(0, 0, SIZE, SIZE).data;
    const edge: Array<[number, number, number]> = [];
    for (let at = 0; at < SIZE; at += 1) {
      for (const [x, y] of [[at, 0], [at, SIZE - 1], [0, at], [SIZE - 1, at]] as const) {
        const offset = (y * SIZE + x) * 4;
        // A see-through edge has no colour of its own to match.
        if (pixels[offset + 3]! < 250) return null;
        edge.push([pixels[offset]!, pixels[offset + 1]!, pixels[offset + 2]!]);
      }
    }
    const mean = [0, 1, 2].map((channel) => edge.reduce((sum, pixel) => sum + pixel[channel]!, 0) / edge.length);
    const spread = Math.max(...[0, 1, 2].map((channel) => Math.sqrt(edge.reduce((sum, pixel) => sum + (pixel[channel]! - mean[channel]!) ** 2, 0) / edge.length)));
    if (spread > UNIFORM) return null;
    const [red, green, blue] = mean.map(Math.round);
    return { colour: `rgb(${red} ${green} ${blue})`, cutout: spread <= STAGE_SPREAD && mean.every((value, channel) => Math.abs(value - STAGE[channel]!) <= STAGE_TOLERANCE) };
  } catch {
    // A picture the browser will not let the page read keeps the neutral frame.
    return null;
  }
}

/**
 * Frames `frame` by the picture now inside it. It runs on every load, so a changed or cleaned picture is framed afresh. Where the Worker
 * said whether the picture is a cut-out (`data-cutout` on the item sheet, V1.16.4 §4.4), that decides the pedestal, not the edge's colour.
 */
export function frameByPhoto(image: HTMLImageElement, frame: HTMLElement): void {
  const backdrop = backdropOf(image);
  const known = image.dataset.cutout;
  frame.classList.toggle("photo-matched", Boolean(backdrop));
  frame.classList.toggle("photo-pedestal", known ? known === "1" : Boolean(backdrop?.cutout));
  if (backdrop) frame.style.setProperty("--photo-bg", backdrop.colour);
  else frame.style.removeProperty("--photo-bg");
}

/** Clears what a picture set, when it fails or is taken away. */
export function unframe(frame: HTMLElement): void {
  frame.classList.remove("photo-matched", "photo-pedestal");
  frame.style.removeProperty("--photo-bg");
}

/** How much of the pedestal tile the item may take, in percent of its side: wide items reach the width, tall ones the height. */
const ITEM_WIDTH = 62;
const ITEM_HEIGHT = 60;

/**
 * Stands a transparent cut-out on the pedestal (item-photo.ts draws it): the picture is cropped to its subject, the same subject crop the
 * thumbnails use (cutout-share.ts), and sized to the plinth. It only positions the picture; the stored cut-out is never changed.
 */
export function seatOnPedestal(image: HTMLImageElement): void {
  const box = image.parentElement;
  if (!box || !image.naturalWidth || !image.naturalHeight) return;
  let rect = { x: 0, y: 0, width: 100, height: 100 };
  try {
    const scale = Math.min(1, 160 / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas ??= document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context) {
      context.clearRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);
      rect = subjectCrop(context.getImageData(0, 0, width, height).data, width, height, rect) ?? rect;
    }
  } catch { /* uncropped still stands on the pedestal, only smaller */ }
  const ratio = (rect.width * image.naturalWidth) / (rect.height * image.naturalHeight);
  const width = Math.min(ITEM_WIDTH, ITEM_HEIGHT * ratio);
  for (const [name, value] of [["--item-w", width], ["--item-h", width / ratio], ["--crop-x", rect.x], ["--crop-y", rect.y], ["--crop-w", rect.width], ["--crop-h", rect.height]] as const) {
    box.style.setProperty(name, name.startsWith("--item") ? `${value}%` : String(value));
  }
  box.classList.add("is-seated");
}

/**
 * Estimates a centered subject crop from an RGBA pixel buffer by comparing interior pixels against the
 * perimeter backdrop color. Returns null when the image is blank/uniform, too small, or already well-framed.
 */
export function detectSubjectCrop(pixels: Uint8ClampedArray, width: number, height: number): PhotoCrop | null {
  if (width < 8 || height < 8 || pixels.length < width * height * 4) return null;
  const border: Array<[number, number, number]> = [];
  for (let x = 0; x < width; x += 1) {
    for (const y of [0, height - 1]) {
      const at = (y * width + x) * 4;
      if (pixels[at + 3]! >= 128) border.push([pixels[at]!, pixels[at + 1]!, pixels[at + 2]!]);
    }
  }
  for (let y = 1; y < height - 1; y += 1) {
    for (const x of [0, width - 1]) {
      const at = (y * width + x) * 4;
      if (pixels[at + 3]! >= 128) border.push([pixels[at]!, pixels[at + 1]!, pixels[at + 2]!]);
    }
  }
  if (border.length < 8) return null;
  const mean = [0, 1, 2].map((c) => border.reduce((sum, p) => sum + p[c]!, 0) / border.length);
  const dist = (at: number) => Math.hypot(pixels[at]! - mean[0]!, pixels[at + 1]! - mean[1]!, pixels[at + 2]! - mean[2]!);
  const borderSpread = Math.sqrt(border.reduce((sum, p) => sum + (p[0]! - mean[0]!) ** 2 + (p[1]! - mean[1]!) ** 2 + (p[2]! - mean[2]!) ** 2, 0) / border.length);
  const threshold = Math.max(24, Math.min(68, borderSpread * 1.9 + 18));

  const rowHits = new Uint16Array(height);
  const colHits = new Uint16Array(width);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      if (pixels[at + 3]! >= 128 && dist(at) > threshold) {
        rowHits[y]! += 1;
        colHits[x]! += 1;
      }
    }
  }
  const minRowHits = Math.max(2, Math.floor(width * 0.04));
  const minColHits = Math.max(2, Math.floor(height * 0.04));
  let top = 0;
  let bottom = height - 1;
  let left = 0;
  let right = width - 1;
  while (top < height && rowHits[top]! < minRowHits) top += 1;
  while (bottom > top && rowHits[bottom]! < minRowHits) bottom -= 1;
  while (left < width && colHits[left]! < minColHits) left += 1;
  while (right > left && colHits[right]! < minColHits) right -= 1;

  if (top >= bottom || left >= right) return null;
  const boxW = ((right - left + 1) / width) * 100;
  const boxH = ((bottom - top + 1) / height) * 100;
  if (boxW < 15 || boxH < 15) return null;
  if (boxW >= 94 && boxH >= 94) return null;

  const padX = Math.max(4, boxW * 0.08);
  const padY = Math.max(4, boxH * 0.08);
  const x = Math.max(0, Math.round((left / width) * 100 - padX));
  const y = Math.max(0, Math.round((top / height) * 100 - padY));
  const maxRight = Math.min(100, Math.round(((right + 1) / width) * 100 + padX));
  const maxBottom = Math.min(100, Math.round(((bottom + 1) / height) * 100 + padY));
  return { x, y, width: Math.max(15, maxRight - x), height: Math.max(15, maxBottom - y) };
}
