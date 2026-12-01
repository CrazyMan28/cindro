import { expect, test } from "bun:test"
import { chatScreenshot, screenshotBlob } from "../src/core/chat-attachments"

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII="
const fileId = "shot_" + "a".repeat(32)
const descriptor = { kind: "attachment", file_id: fileId, mime: "image/png", size: atob(png).length,
  caption: "  Private desktop  " }
const response = { file_id: fileId, mime: "image/png", b64: png }

test("only bounded PNG descriptors from the active conversation are accepted", () => {
  expect(chatScreenshot("sess_a", descriptor)).toEqual({
    sessionId: "sess_a", fileId, size: atob(png).length, caption: "Private desktop",
  })
  expect(chatScreenshot("sess_a", { ...descriptor, session_id: "sess_b" })).toBeUndefined()
  expect(chatScreenshot("sess_a", { ...descriptor, file_id: fileId + "\n" })).toBeUndefined()
  expect(chatScreenshot("sess_a", { ...descriptor, mime: "image/svg+xml" })).toBeUndefined()
  expect(chatScreenshot("sess_a", { ...descriptor, size: 6 * 1024 * 1024 + 1 })).toBeUndefined()
})

test("the preview accepts only matching, bounded PNG bytes from the resolver", async () => {
  const attachment = chatScreenshot("sess_a", descriptor)!
  const blob = screenshotBlob(attachment, response)!
  expect(blob.type).toBe("image/png")
  expect(blob.size).toBe(attachment.size)
  expect(new Uint8Array(await blob.arrayBuffer()).slice(0, 8)).toEqual(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]))

  expect(screenshotBlob(attachment, { ...response, file_id: "shot_" + "b".repeat(32) })).toBeUndefined()
  expect(screenshotBlob(attachment, { ...response, mime: "image/jpeg" })).toBeUndefined()
  expect(screenshotBlob(attachment, { ...response, b64: "https://example.invalid/screenshot.png" })).toBeUndefined()
  expect(screenshotBlob(attachment, { ...response, b64: "AAAA" + png.slice(4) })).toBeUndefined()
  expect(screenshotBlob(attachment, { ...response, b64: png.slice(0, -4) + "AAAA" })).toBeUndefined()
  expect(screenshotBlob(attachment, { ...response, b64: png.slice(0, 8) + "\n" + png.slice(9) })).toBeUndefined()

  const bytes = Uint8Array.from(atob(png), (value) => value.charCodeAt(0))
  const header = new DataView(bytes.buffer)
  header.setUint32(16, 4096)
  header.setUint32(20, 4096)
  expect(screenshotBlob(attachment, { ...response, b64: btoa(String.fromCharCode(...bytes)) })).toBeUndefined()
})
