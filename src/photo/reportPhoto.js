export const maxRawPhotoBytes = 15 * 1024 * 1024;
export const maxCompressedPhotoBytes = 1024 * 1024;

export function validateReportPhoto(file) {
  if (!file) return null;
  if (!['image/jpeg', 'image/png'].includes(file.type)) {
    throw new Error('Choose a JPEG or PNG photo.');
  }
  if (!Number.isInteger(file.size) || file.size < 1 || file.size > maxRawPhotoBytes) {
    throw new Error('Photo must be between 1 byte and 15 MiB.');
  }
  return file;
}

async function decodePhoto(file) {
  if (typeof createImageBitmap === 'function') {
    return await createImageBitmap(file);
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Photo could not be decoded.'));
      element.src = url;
    });
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasFor(image, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Photo processing is unavailable in this browser.');
  context.fillStyle = '#FFFFFF';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

function canvasBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('Photo compression failed.')),
      'image/jpeg',
      quality
    );
  });
}

async function blobBase64(blob) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Photo could not be read.'));
    reader.readAsDataURL(blob);
  });
  const comma = dataUrl.indexOf(',');
  return dataUrl.slice(comma + 1);
}

export async function compressReportPhoto(file) {
  validateReportPhoto(file);
  const image = await decodePhoto(file);
  const sourceWidth = image.naturalWidth ?? image.width;
  const sourceHeight = image.naturalHeight ?? image.height;
  if (!Number.isInteger(sourceWidth) || !Number.isInteger(sourceHeight) ||
    sourceWidth < 1 || sourceHeight < 1 || sourceWidth * sourceHeight > 40 * 1000 * 1000) {
    throw new Error('Photo dimensions are not supported.');
  }

  try {
    for (const limit of [2048, 1600, 1200]) {
      const scale = Math.min(1, limit / Math.max(sourceWidth, sourceHeight));
      const width = Math.max(1, Math.round(sourceWidth * scale));
      const height = Math.max(1, Math.round(sourceHeight * scale));
      const canvas = canvasFor(image, width, height);
      for (const quality of [0.82, 0.72, 0.62, 0.52, 0.42]) {
        const blob = await canvasBlob(canvas, quality);
        if (blob.size <= maxCompressedPhotoBytes) {
          return {
            blob,
            data: await blobBase64(blob),
            previewUrl: URL.createObjectURL(blob),
            width,
            height,
            sizeBytes: blob.size
          };
        }
      }
    }
  } finally {
    if (typeof image.close === 'function') image.close();
  }
  throw new Error('Compressed photo exceeds 1 MiB.');
}
