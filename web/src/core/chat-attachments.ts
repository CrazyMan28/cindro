const pngMime = "image/png"
const screenshotId = /^shot_[0-9a-f]{32}$/
const maxScreenshotBytes = 6 * 1024 * 1024
const maxScreenshotDimension = 4096
const maxScreenshotPixels = 8 * 1024 * 1024
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]
const pngEnd = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]

export interface ChatScreenshot {
  sessionId: string
  fileId: string
  size: number
  caption: string
}

export function chatScreenshot(sessionId: string, event: Record<string, unknown>): ChatScreenshot | undefined {
  const { file_id, mime, size, caption } = event
  if (event.kind !== "attachment" || !sessionId ||
      (event.session_id !== undefined && event.session_id !== sessionId) ||
      typeof file_id !== "string" || file_id.length !== 37 || !screenshotId.test(file_id) ||
      mime !== pngMime || typeof size !== "number" || !Number.isSafeInteger(size) ||
      size < 45 || size > maxScreenshotBytes) return

  return {
    sessionId,
    fileId: file_id,
    size,
    caption: typeof caption === "string" ? caption.trim().slice(0, 160) : "",
  }
}

export function screenshotBlob(attachment: ChatScreenshot, response: Record<string, unknown>): Blob | undefined {
  const { file_id, mime, b64 } = response
  const { size } = attachment
  if (file_id !== attachment.fileId || mime !== pngMime || typeof b64 !== "string" ||
      b64.length !== Math.ceil(size / 3) * 4 || /[^A-Za-z0-9+/=]/.test(b64)) return

  const padding = (3 - size % 3) % 3
  if (b64.indexOf("=") !== (padding ? b64.length - padding : -1)) return

  let decoded: string
  try {
    decoded = atob(b64)
  } catch {
    return
  }
  if (decoded.length !== size ||
      !pngSignature.every((byte, index) => decoded.charCodeAt(index) === byte) ||
      !pngEnd.every((byte, index) => decoded.charCodeAt(size - pngEnd.length + index) === byte)) return

  const bytes = new Uint8Array(size)
  for (let i = 0; i < size; i++) bytes[i] = decoded.charCodeAt(i)
  const header = new DataView(bytes.buffer)
  if (header.getUint32(8) !== 13 || decoded.slice(12, 16) !== "IHDR") return
  const width = header.getUint32(16)
  const height = header.getUint32(20)
  if (!width || !height || width > maxScreenshotDimension || height > maxScreenshotDimension ||
      width * height > maxScreenshotPixels) return

  return new Blob([bytes], { type: pngMime })
}
