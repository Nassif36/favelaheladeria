import { configuration, json, readPassword, sameSecret } from './catalog.js';
import { MAX_UPLOAD_BYTES, checkImageUpload, uploadedImageFile, uploadedImagePath } from '../../js/lib/image-upload.js';

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function sha256Hex(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function readImage(request) {
  const tooLarge = () => Object.assign(new Error('La imagen pesa más de 1 MB.'), { status: 413 });
  if (Number(request.headers.get('content-length') || 0) > MAX_UPLOAD_BYTES) throw tooLarge();
  if (!request.body) throw Object.assign(new Error('Falta la imagen.'), { status: 400 });
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_UPLOAD_BYTES) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export async function handleUpload(request, env, fetchImpl = fetch) {
  let config;
  try {
    config = configuration(env);
  } catch (error) {
    return json(503, { error: error.message });
  }
  const url = new URL(request.url);
  if (request.headers.get('origin') !== url.origin) return json(403, { error: 'Origen no permitido.' });
  const password = readPassword(request.headers.get('authorization') || '');
  if (!password || !(await sameSecret(password, env.ADMIN_PASSWORD))) {
    return json(401, { error: 'Contraseña incorrecta.' });
  }
  if ((request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() !== 'image/webp') {
    return json(415, { error: 'La imagen debe enviarse como WebP.' });
  }

  let bytes;
  const slug = url.searchParams.get('name');
  try {
    bytes = await readImage(request);
    checkImageUpload(slug, bytes);
  } catch (error) {
    return json(error.status || 400, { error: error.message });
  }

  const file = uploadedImageFile(slug, await sha256Hex(bytes));
  const path = uploadedImagePath(file);
  const endpoint = `${config.base}/contents/${path}`;
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    'User-Agent': 'favela-almacen-admin',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  try {
    const existing = await fetchImpl(`${endpoint}?ref=${encodeURIComponent(config.branch)}`, { headers, redirect: 'manual' });
    await existing.body?.cancel();
    if (existing.status === 200) return json(200, { path, mode: 'github' });
    if (existing.status !== 404) return json(502, { error: `GitHub respondió ${existing.status} al revisar la imagen.` });
    const response = await fetchImpl(endpoint, {
      method: 'PUT',
      redirect: 'manual',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: `Subir imagen ${file} desde Favela Almacén`,
        content: toBase64(bytes),
        branch: config.branch
      })
    });
    if (!response.ok) return json(502, { error: `GitHub respondió ${response.status} al guardar la imagen.` });
    return json(201, { path, mode: 'github' });
  } catch (error) {
    console.error('No se pudo subir la imagen a GitHub.', error.message);
    return json(502, { error: 'No se pudo subir la imagen a GitHub. Revisá la configuración y los permisos.' });
  }
}

export const onRequestPut = ({ request, env }) => handleUpload(request, env);
