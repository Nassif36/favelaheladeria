import { MAX_UPLOAD_BYTES } from './image-upload.js';

const MAX_SIDE = 800;
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
// Cada intento reduce calidad o tamaño hasta que entre en el límite de la subida.
const ATTEMPTS = [[1, 0.8], [1, 0.65], [0.75, 0.65], [0.5, 0.6]];

function encode(canvas, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
}

/** Convierte una imagen elegida por el usuario a WebP (máximo 800 px) dentro del navegador. */
export async function imageFileToWebp(file) {
  if (!file.size) throw new Error('El archivo está vacío.');
  if (file.size > MAX_SOURCE_BYTES) throw new Error('La imagen original pesa más de 25 MB.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('No se pudo leer la imagen. Elegí un archivo JPG, PNG o WebP.');
  }
  try {
    const fit = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    for (const [scale, quality] of ATTEMPTS) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * fit * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * fit * scale));
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await encode(canvas, quality);
      if (!blob || blob.type !== 'image/webp') throw new Error('Este navegador no puede convertir imágenes a WebP.');
      if (blob.size <= MAX_UPLOAD_BYTES) return blob;
    }
  } finally {
    bitmap.close();
  }
  throw new Error('La imagen sigue pesando demasiado después de optimizarla. Probá con otra.');
}
