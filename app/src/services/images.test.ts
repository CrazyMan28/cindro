import { describe, expect, it } from "vitest";
import { fitSize, IMAGE_MAX_PX, IMAGE_QUALITY, MAX_IMAGES, prepareImage, type ImageDeps } from "./images";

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
  it("sends at most 4 images a message", () => {
    expect(MAX_IMAGES).toBe(4);
  });
});

/** A canvas and decoder that record what prepareImage asks of them. */
function fakeDeps(width: number, height: number) {
  const calls: string[] = [];
  const deps: ImageDeps = {
    decode: () => Promise.resolve({ width, height, close: () => { calls.push("close"); } }),
    draw: (_bitmap, size, background) => {
      calls.push(`draw ${String(size.width)}x${String(size.height)} on ${background ?? "nothing"}`);
      return {
        encode: (mime, quality) => {
          calls.push(`encode ${mime} ${String(quality)}`);
          return Promise.resolve(new Blob([new Uint8Array([9, 9])], { type: mime }));
        },
      };
    },
  };
  return { deps, calls };
}

const file = (type: string, name = "pic") => new File([new Uint8Array([1, 2, 3])], name, { type });

describe("prepareImage (S05 fixes)", () => {
  it("sends a small PNG, JPEG, WebP or GIF as it is, in its own type", async () => {
    for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif"]) {
      const { deps, calls } = fakeDeps(800, 600);
      const out = await prepareImage(file(type), deps);
      expect(out).toEqual({ name: "pic", mime: type, b64: "AQID" });
      expect(calls.some((c) => c.startsWith("encode"))).toBe(false);
    }
  });

  it("re-encodes a small image of any other type (Core would mislabel it) as JPEG q82 on white", async () => {
    for (const type of ["image/bmp", "image/svg+xml", "image/avif", "image/tiff", ""]) {
      const { deps, calls } = fakeDeps(800, 600);
      const out = await prepareImage(file(type), deps);
      expect(out.mime).toBe("image/jpeg");
      expect(out.b64).toBe("CQk=");
      expect(calls).toContain("draw 800x600 on white");
      expect(calls).toContain(`encode image/jpeg ${String(IMAGE_QUALITY)}`);
    }
  });

  it("fits a large image to 1600 px as JPEG q82, drawn on white so transparency never turns black", async () => {
    const { deps, calls } = fakeDeps(4000, 3000);
    const out = await prepareImage(file("image/png"), deps);
    expect(out.mime).toBe("image/jpeg");
    expect(calls).toEqual(["draw 1600x1200 on white", "close", "encode image/jpeg 0.82"]);
  });
});
