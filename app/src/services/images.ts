/** S05: images for `session.send` (N.clipboard-image-paste). Built in the green step. */
export const IMAGE_MAX_PX = 0;
export const IMAGE_QUALITY = 0;
export const MAX_IMAGES = 0;

export interface PreparedImage {
  name: string;
  mime: string;
  b64: string;
}

export function fitSize(width: number, height: number): { width: number; height: number } {
  return { width, height };
}

export function prepareImage(file: File): Promise<PreparedImage> {
  return Promise.reject(new Error(`not built: ${file.name}`));
}
