export interface CompressedProofImage {
  imageDataUrl: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  fileName: string;
  sizeBytes: number;
  width: number;
  height: number;
}

const MAX_RAW_FILE_BYTES = 15 * 1024 * 1024; // 15 MB raw input cap
const MAX_DATA_URL_LENGTH = 215_000; // Strictly under Firestore rule limit (240,000)

function sanitizeFileName(name: string): string {
  const cleaned = (name || 'payment-proof.jpg').trim().replace(/\s+/g, ' ');
  return cleaned.length > 140 ? cleaned.slice(0, 140) : cleaned;
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('ইমেজটি পড়া যাচ্ছে না। অনুগ্রহ করে JPG, PNG বা WebP স্ক্রিনশট দিন।'));
    };
    img.src = objectUrl;
  });
}

function renderCanvasDataUrl(
  img: HTMLImageElement,
  maxDimension: number,
  mimeType: 'image/jpeg' | 'image/webp',
  quality: number
): { dataUrl: string; width: number; height: number } {
  const srcW = img.naturalWidth || img.width || 1;
  const srcH = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('আপনার ব্রাউজারে ইমেজ প্রসেস করা যায়নি।');
  }

  // Paint white backdrop so transparent PNG screenshots stay readable when converted to JPEG
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);

  const dataUrl = canvas.toDataURL(mimeType, quality);
  return { dataUrl, width, height };
}

/**
 * Compresses a payment proof screenshot client-side into a sharp, legible JPEG/WebP
 * data URL strictly under the Firestore document schema cap (~155 KB).
 */
export async function compressPaymentProofImage(file: File): Promise<CompressedProofImage> {
  if (!file) {
    throw new Error('কোনো ফাইল সিলেক্ট করা হয়নি।');
  }
  if (!file.type.startsWith('image/')) {
    throw new Error('শুধুমাত্র ইমেজ বা স্ক্রিনশট ফাইল (JPG, PNG, WebP) আপলোড করুন।');
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error('ইমেজটি অনেক বড় (সর্বোচ্চ 15 MB)। ছোট স্ক্রিনশট দিন।');
  }

  const img = await loadImageFromFile(file);

  const attempts: Array<{ maxDim: number; quality: number }> = [
    { maxDim: 1280, quality: 0.78 },
    { maxDim: 1100, quality: 0.7 },
    { maxDim: 960, quality: 0.64 },
    { maxDim: 820, quality: 0.56 },
    { maxDim: 700, quality: 0.5 },
    { maxDim: 600, quality: 0.44 },
    { maxDim: 520, quality: 0.38 },
  ];

  let best: { dataUrl: string; width: number; height: number } | null = null;

  for (const step of attempts) {
    const candidate = renderCanvasDataUrl(img, step.maxDim, 'image/jpeg', step.quality);
    best = candidate;
    if (candidate.dataUrl.length <= MAX_DATA_URL_LENGTH) {
      return {
        imageDataUrl: candidate.dataUrl,
        mimeType: 'image/jpeg',
        fileName: sanitizeFileName(file.name),
        sizeBytes: candidate.dataUrl.length,
        width: candidate.width,
        height: candidate.height,
      };
    }
  }

  // Final aggressive pass if the screenshot has extreme high-frequency detail
  const finalCandidate = renderCanvasDataUrl(img, 440, 'image/jpeg', 0.32);
  if (finalCandidate.dataUrl.length <= MAX_DATA_URL_LENGTH) {
    return {
      imageDataUrl: finalCandidate.dataUrl,
      mimeType: 'image/jpeg',
      fileName: sanitizeFileName(file.name),
      sizeBytes: finalCandidate.dataUrl.length,
      width: finalCandidate.width,
      height: finalCandidate.height,
    };
  }

  throw new Error(
    `স্ক্রিনশটটি কমপ্রেস করার পরও বড় (${Math.round((best?.dataUrl.length || 0) / 1024)} KB)। অনুগ্রহ করে ক্রপ করে আবার চেষ্টা করুন।`
  );
}
