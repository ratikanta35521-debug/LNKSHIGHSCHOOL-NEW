/**
 * Compresses an uploaded image File to fit within maxWidth x maxHeight
 * and returns a compact Base64 JPEG data URL suitable for permanent Turso storage.
 */
export async function compressImageFileToBase64(
  file: File,
  maxWidth = 250,
  maxHeight = 250,
  quality = 0.82
): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image file.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxWidth / (img.width || 1), maxHeight / (img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Image compression is not supported in this browser.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Captures a square/aspect-cropped frame from an active HTMLVideoElement (live camera)
 * and compresses it to maxSize x maxSize (default 250x250px) JPEG Base64.
 */
export function captureVideoFrameToBase64(
  video: HTMLVideoElement,
  maxSize = 250,
  quality = 0.82
): string {
  const vw = video.videoWidth || 320;
  const vh = video.videoHeight || 320;
  const side = Math.min(vw, vh);
  const sx = Math.floor((vw - side) / 2);
  const sy = Math.floor((vh - side) / 2);

  const canvas = document.createElement('canvas');
  canvas.width = maxSize;
  canvas.height = maxSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Camera capture canvas unavailable.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, sx, sy, side, side, 0, 0, maxSize, maxSize);
  return canvas.toDataURL('image/jpeg', quality);
}
