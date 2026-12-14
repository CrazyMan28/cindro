import { describe, expect, it } from "vitest";
import { fitSize, IMAGE_MAX_PX, IMAGE_QUALITY, MAX_IMAGES } from "./images";

describe("image downscale (S05, N.clipboard-image-paste)", () => {
  it("fits the longest side to 1600 px, keeping the shape", () => {
    expect(IMAGE_MAX_PX).toBe(1600);
    expect(fitSize(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitSize(900, 3600)).toEqual({ width: 400, height: 1600 });
  });
  it("keeps a small image as it is", () => {
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitSize(1600, 1600)).toEqual({ width: 1600, height: 1600 });
  });
  it("never rounds a side to 0", () => {
    expect(fitSize(16000, 2)).toEqual({ width: 1600, height: 1 });
  });
  it("sends JPEG at quality 0.82, at most 4 images a message", () => {
    expect(IMAGE_QUALITY).toBe(0.82);
    expect(MAX_IMAGES).toBe(4);
  });
});
