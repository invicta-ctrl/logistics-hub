import { describe, expect, it } from "vitest";
import { detectSubjectCrop } from "../src/photo-frame";

function makeRgba(width: number, height: number, bg: [number, number, number], box?: { x0: number; y0: number; x1: number; y1: number; fg: [number, number, number] }) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const inBox = box && x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1;
      const [r, g, b] = inBox ? box.fg : bg;
      data[at] = r;
      data[at + 1] = g;
      data[at + 2] = b;
      data[at + 3] = 255;
    }
  }
  return data;
}

describe("detectSubjectCrop", () => {
  it("returns null for a uniform blank image", () => {
    const pixels = makeRgba(40, 40, [232, 227, 221]);
    expect(detectSubjectCrop(pixels, 40, 40)).toBeNull();
  });

  it("detects and pads an off-center subject on a plain backdrop", () => {
    const pixels = makeRgba(40, 40, [240, 238, 235], { x0: 16, y0: 14, x1: 30, y1: 28, fg: [122, 20, 25] });
    const crop = detectSubjectCrop(pixels, 40, 40);
    expect(crop).not.toBeNull();
    expect(crop!.x).toBeGreaterThanOrEqual(25);
    expect(crop!.x).toBeLessThanOrEqual(40);
    expect(crop!.y).toBeGreaterThanOrEqual(20);
    expect(crop!.width).toBeGreaterThanOrEqual(35);
    expect(crop!.width).toBeLessThan(70);
  });

  it("returns null when the subject already fills the frame", () => {
    const pixels = makeRgba(40, 40, [240, 240, 240], { x0: 1, y0: 1, x1: 39, y1: 39, fg: [40, 40, 40] });
    expect(detectSubjectCrop(pixels, 40, 40)).toBeNull();
  });

  it("returns null for tiny noise speckles", () => {
    const pixels = makeRgba(40, 40, [240, 240, 240], { x0: 18, y0: 18, x1: 20, y1: 20, fg: [20, 20, 20] });
    expect(detectSubjectCrop(pixels, 40, 40)).toBeNull();
  });
});
