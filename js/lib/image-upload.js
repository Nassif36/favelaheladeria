import { slugify } from './format.js';

export const MAX_UPLOAD_BYTES = 1024 * 1024;
const UPLOAD_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function uploadSlug(text) {
  return slugify(text).slice(0, 40).replace(/-+$/, '') || 'producto';
}

function ascii(bytes, start, end) {
  return String.fromCharCode(...bytes.subarray(start, end));
}

function isStaticWebp(bytes) {
  if (bytes.length < 30 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 12) !== 'WEBP') return false;
  const riffSize = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
  if (riffSize + 8 !== bytes.length) return false;
  const chunk = ascii(bytes, 12, 16);
  if (chunk === 'VP8X') return (bytes[20] & 0x02) === 0;
  return chunk === 'VP8 ' || chunk === 'VP8L';
}

function rejection(status, message) {
  return Object.assign(new Error(message), { status });
}

/** Valida lo que el servidor va a guardar; lanza un error con `status` HTTP si no corresponde. */
export function checkImageUpload(slug, bytes) {
  if (typeof slug !== 'string' || !UPLOAD_SLUG.test(slug) || slug.length > 40) {
    throw rejection(400, 'El nombre de la imagen no es válido.');
  }
  if (!bytes?.length) throw rejection(400, 'Falta la imagen.');
  if (bytes.length > MAX_UPLOAD_BYTES) throw rejection(413, 'La imagen pesa más de 1 MB.');
  if (!isStaticWebp(bytes)) throw rejection(415, 'La imagen debe ser un archivo WebP sin animación.');
}

/** El nombre incluye parte del hash del contenido: una subida nunca pisa otra foto distinta. */
export function uploadedImageFile(slug, hashHex) {
  return `${slug}-${hashHex.slice(0, 12)}.webp`;
}

export function uploadedImagePath(file) {
  return `assets/products/${file}`;
}
