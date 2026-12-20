export const MAX_IMAGE_DATA_URL_LENGTH = 160000;
export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

const ALLOWED_IMAGE_EXT_RE = /\.(png|jpe?g|webp)$/i;

export function isAllowedImageBlob(file: Blob): boolean {
  const mime = (file.type || '').toLowerCase().trim();
  if (ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
    return true;
  }
  if (!mime && 'name' in file && typeof (file as File).name === 'string') {
    return ALLOWED_IMAGE_EXT_RE.test((file as File).name.trim());
  }
  return false;
}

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
    img.onload = () => {
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        reject(new Error('Ảnh không hợp lệ hoặc bị hỏng.'));
        return;
      }
      resolve(img);
    };
    img.onerror = () => reject(new Error('Không thể tải ảnh.'));
    img.src = src;
  });
}

/**
 * Resize and compress a pasted screenshot/image into a compact JPEG Data URL
 * strictly under MAX_IMAGE_DATA_URL_LENGTH so it fits safely inside Firestore
 * and syncs quickly across clients.
 */
export async function compressImageToDataUrl(file: Blob): Promise<string> {
  if (!isAllowedImageBlob(file)) {
    throw new Error('Chỉ hỗ trợ định dạng ảnh chụp màn hình (PNG, JPG, WebP).');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImage(rawDataUrl);

  const attempts: Array<{ maxDim: number; quality: number }> = [
    { maxDim: 960, quality: 0.68 },
    { maxDim: 800, quality: 0.58 },
    { maxDim: 640, quality: 0.5 },
    { maxDim: 520, quality: 0.42 },
    { maxDim: 420, quality: 0.36 },
    { maxDim: 320, quality: 0.3 },
  ];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ xử lý hình ảnh.');
  }

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  for (const { maxDim, quality } of attempts) {
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH, 1));
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));
    canvas.width = width;
    canvas.height = height;

    // White background so transparent PNGs paste cleanly as JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (
      dataUrl.startsWith('data:image/jpeg;base64,') &&
      dataUrl.length >= 30 &&
      dataUrl.length <= MAX_IMAGE_DATA_URL_LENGTH
    ) {
      return dataUrl;
    }
  }

  throw new Error('Ảnh quá lớn, vui lòng chụp vùng nhỏ hơn.');
}
