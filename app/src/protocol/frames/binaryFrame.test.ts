import { describe, expect, it, vi } from "vitest";
import vectors from "../../../tests/vectors/binary-frames.json";
import { decodeFrame, drawFrame, encodeFrame, MAX_HEADER, MAX_IMAGE, splitFrame, type BinaryFrame } from "./binaryFrame";
import { caseBytes, fakeJpeg, headerText, type FrameCase } from "./testFrames";

const cases = vectors.cases as FrameCase[];
const [firstCase] = cases;
if (!firstCase) throw new Error("the vectors have no cases");

describe("binary frames (tests/vectors/binary-frames.json, shared with Rust)", () => {
  it("limits are 4096 and 2 MiB", () => {
    expect(MAX_HEADER).toBe(4096);
    expect(MAX_IMAGE).toBe(2 * 1024 * 1024);
  });

  it("padded headers are the exact size the case asks for", () => {
    for (const c of cases.filter((x) => x.padHeaderTo !== undefined)) {
      expect(new TextEncoder().encode(headerText(c)).length, c.name).toBe(c.padHeaderTo);
    }
  });

  for (const c of cases) {
    it(c.name, () => {
      const got = splitFrame(caseBytes(c));
      if (!c.want.ok) {
        expect(got).toEqual({ ok: false, error: c.want.error });
        return;
      }
      expect(got.ok).toBe(true);
      if (!got.ok) return;
      const f = got.frame;
      expect(f.t).toBe(c.want.t);
      expect(f.image.length).toBe(c.want.image_len);
      if (f.t === "desktop.frame") expect({ watch_id: f.watchId, desk_id: f.deskId }).toEqual({ watch_id: c.want.watch_id, desk_id: c.want.desk_id });
      else expect(f.sessionId).toBe(c.want.session_id);
    });
  }

  it("every error the vectors name is one splitFrame can give", () => {
    const named = new Set(cases.flatMap((c) => (c.want.ok ? [] : [c.want.error])));
    expect([...named].sort()).toEqual([...vectors.errors].sort());
  });

  it("accepts an ArrayBuffer and a view into a larger buffer", () => {
    const bytes = caseBytes(firstCase);
    expect(splitFrame(bytes.buffer as ArrayBuffer).ok).toBe(true);
    const bigger = new Uint8Array(bytes.length + 8);
    bigger.set(bytes, 3);
    expect(splitFrame(bigger.subarray(3, 3 + bytes.length)).ok).toBe(true);
  });

  it("the image is a view, not a copy", () => {
    const bytes = caseBytes(firstCase);
    const got = splitFrame(bytes);
    expect(got.ok && got.frame.image.buffer).toBe(bytes.buffer);
  });

  it("encodeFrame writes what splitFrame reads", () => {
    const img = fakeJpeg(32);
    const bytes = encodeFrame({ t: "desktop.frame", watch_id: "w9", desk_id: "d9" }, img);
    const got = splitFrame(bytes);
    expect(got.ok && got.frame).toMatchObject({ t: "desktop.frame", watchId: "w9", deskId: "d9" });
    expect(got.ok && [...got.frame.image]).toEqual([...img]);
  });
});

describe("decode and draw (ARCHITECTURE 4.5)", () => {
  const frame = (): BinaryFrame => ({ t: "desktop.frame", watchId: "w", deskId: "d", image: fakeJpeg(16) });

  it("decodes through createImageBitmap with a JPEG blob", async () => {
    const bitmap = { width: 4, height: 3, close: vi.fn() } as unknown as ImageBitmap;
    const create = vi.fn<(b: Blob) => Promise<ImageBitmap>>(() => Promise.resolve(bitmap));
    await expect(decodeFrame(frame(), create)).resolves.toBe(bitmap);
    const blob = create.mock.calls[0]?.[0];
    expect(blob?.type).toBe("image/jpeg");
    expect(blob?.size).toBe(16);
  });

  it("decodes through ImageDecoder when the browser has one, and closes the decoder", async () => {
    const image = { displayWidth: 4, displayHeight: 3, close: vi.fn() } as unknown as VideoFrame;
    const inits: ImageDecoderInit[] = [];
    const closed = vi.fn();
    class FakeDecoder {
      constructor(init: ImageDecoderInit) { inits.push(init); }
      decode() { return Promise.resolve({ image, complete: true }); }
      close() { closed(); }
    }
    const create = vi.fn<(b: Blob) => Promise<ImageBitmap>>();
    await expect(decodeFrame(frame(), create, FakeDecoder as unknown as typeof ImageDecoder)).resolves.toBe(image);
    expect(inits[0]?.type).toBe("image/jpeg");
    expect((inits[0]?.data as Uint8Array).length).toBe(16);
    expect(closed).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  });

  it("falls back to createImageBitmap when ImageDecoder cannot even be made for the frame", async () => {
    const bitmap = { width: 1, height: 1, close: vi.fn() } as unknown as ImageBitmap;
    const create = vi.fn(() => Promise.resolve(bitmap));
    const Unsupported = function Unsupported() {
      throw new DOMException("image/jpeg is not supported", "NotSupportedError");
    };
    await expect(decodeFrame(frame(), create, Unsupported as unknown as typeof ImageDecoder)).resolves.toBe(bitmap);
    expect(create).toHaveBeenCalledOnce();
  });

  it("falls back to createImageBitmap when ImageDecoder cannot decode the frame", async () => {
    const bitmap = { width: 4, height: 3, close: vi.fn() } as unknown as ImageBitmap;
    const closed = vi.fn();
    class FailingDecoder {
      decode() { return Promise.reject(new Error("unsupported")); }
      close() { closed(); }
    }
    const create = vi.fn<(b: Blob) => Promise<ImageBitmap>>(() => Promise.resolve(bitmap));
    await expect(decodeFrame(frame(), create, FailingDecoder as unknown as typeof ImageDecoder)).resolves.toBe(bitmap);
    expect(closed).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
  });

  it("draws a decoded VideoFrame at its display size and closes it", () => {
    const close = vi.fn();
    const image = { displayWidth: 1920, displayHeight: 1080, codedWidth: 1920, codedHeight: 1088, close } as unknown as VideoFrame;
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: vi.fn(() => ({ drawImage })) } as unknown as HTMLCanvasElement;
    drawFrame(canvas, image);
    expect([canvas.width, canvas.height]).toEqual([1920, 1080]);
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0);
    expect(close).toHaveBeenCalledOnce();
  });

  it("draws into the canvas at the bitmap's size and closes the bitmap", () => {
    const close = vi.fn();
    const bitmap = { width: 640, height: 400, close } as unknown as ImageBitmap;
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: vi.fn(() => ({ drawImage })) } as unknown as HTMLCanvasElement;
    drawFrame(canvas, bitmap);
    expect([canvas.width, canvas.height]).toEqual([640, 400]);
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
    expect(close).toHaveBeenCalledOnce();
  });

  it("closes the bitmap even when the canvas has no 2d context", () => {
    const close = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => null } as unknown as HTMLCanvasElement;
    const bitmap: unknown = { width: 1, height: 1, close };
    drawFrame(canvas, bitmap as ImageBitmap);
    expect(close).toHaveBeenCalledOnce();
  });
});
