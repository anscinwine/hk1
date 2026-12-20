export const MAX_IMAGE_DATA_URL_LENGTH = 260000;
export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Không thể đọc dữ liệu ảnh.'));
      }
    };
    reader.onerror = () => reject(new Error('Không thể đọc dữ liệu ảnh.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể tải ảnh.'));
    img.src = src;
  });
}

/**
 * Resize and compress a pasted screenshot/image into a compact JPEG Data URL
 * strictly under MAX_IMAGE_DATA_URL_LENGTH so it fits safely inside Firestore.
 */
export async function compressImageToDataUrl(file: Blob): Promise<string> {
  if (!ALLOWED_IMAGE_MIME_TYPES.has(file.type)) {
    throw new Error('Chỉ hỗ trợ định dạng ảnh chụp màn hình (PNG, JPG, WebP).');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImage(rawDataUrl);

  const attempts: Array<{ maxDim: number; quality: number }> = [
    { maxDim: 960, quality: 0.72 },
    { maxDim: 800, quality: 0.62 },
    { maxDim: 640, quality: 0.52 },
    { maxDim: 480, quality: 0.42 },
  ];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ xử lý hình ảnh.');
  }

  for (const { maxDim, quality } of attempts) {
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    canvas.width = width;
    canvas.height = height;

    // White background so transparent PNGs paste cleanly as JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= MAX_IMAGE_DATA_URL_LENGTH) {
      return dataUrl;
    }
  }

  throw new Error('Ảnh quá lớn, vui lòng chọn ảnh nhỏ hơn.');
}
