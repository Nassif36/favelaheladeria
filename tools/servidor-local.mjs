import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogFromSaveBody, validateCatalog } from '../js/lib/catalog.js';
import { MAX_UPLOAD_BYTES, checkImageUpload, uploadedImageFile, uploadedImagePath } from '../js/lib/image-upload.js';
import { validateHelados } from '../js/lib/helados.js';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
};

function etag(buffer) {
  return `"${createHash('sha256').update(buffer).digest('hex')}"`;
}

function send(response, status, body, type = 'application/json; charset=utf-8', headers = {}) {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' https:; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    ...headers
  });
  response.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function readBuffer(request, limit, message) {
  const chunks = [];
  let length = 0;
  let tooLarge = false;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) {
      tooLarge = true;
      chunks.length = 0;
    } else if (!tooLarge) {
      chunks.push(chunk);
    }
  }
  if (tooLarge) throw Object.assign(new Error(message), { status: 413 });
  return Buffer.concat(chunks);
}

async function readBody(request) {
  return (await readBuffer(request, MAX_BODY_BYTES, 'El catálogo es demasiado grande.')).toString('utf8');
}

export function createLocalServer({ root = PROJECT_ROOT, catalogPath = join(root, 'data', 'catalog.json'), heladosPath = join(root, 'data', 'helados.json') } = {}) {
  const base = resolve(root);
  let writeQueue = Promise.resolve();

  async function saveHelados(request, response) {
    if (request.headers.origin !== `http://${request.headers.host}`) {
      return send(response, 403, { error: 'Origen no permitido.' });
    }
    if ((request.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
      return send(response, 415, { error: 'Los datos deben enviarse como JSON.' });
    }
    const previousRevision = request.headers['if-match'];
    if (!previousRevision) return send(response, 428, { error: 'Falta la versión; recargá la página.' });
    let catalog;
    try {
      catalog = validateHelados(JSON.parse(await readBody(request)));
    } catch (error) {
      return send(response, error.status || 400, { error: error.status ? error.message : `Datos inválidos: ${error.message}` });
    }
    const job = writeQueue.then(async () => {
      const current = await readFile(heladosPath);
      if (etag(current) !== previousRevision) return null;
      catalog.updatedAt = new Date().toISOString();
      const contents = `${JSON.stringify(catalog, null, 2)}\n`;
      const temporaryPath = `${heladosPath}.${randomBytes(8).toString('hex')}.tmp`;
      await writeFile(temporaryPath, contents, { encoding: 'utf8', flag: 'wx' });
      try {
        await rename(temporaryPath, heladosPath);
      } catch (error) {
        await unlink(temporaryPath).catch(() => {});
        throw error;
      }
      return { catalog, revision: etag(Buffer.from(contents)) };
    });
    writeQueue = job.then(() => undefined, () => undefined);
    const result = await job;
    if (!result) return send(response, 409, { error: 'Los datos cambiaron en otra ventana.' });
    return send(response, 200, { catalog: result.catalog, mode: 'local' }, undefined, {
      ETag: result.revision,
      'X-Catalog-Mode': 'local'
    });
  }

  async function saveCatalog(request, response) {
    if (request.headers.origin !== `http://${request.headers.host}`) {
      return send(response, 403, { error: 'Origen no permitido.' });
    }
    if ((request.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
      return send(response, 415, { error: 'El catálogo debe enviarse como JSON.' });
    }
    const previousRevision = request.headers['if-match'];
    if (!previousRevision) return send(response, 428, { error: 'Falta la versión del catálogo; recargá la página.' });
    if (Number(request.headers['content-length']) > MAX_BODY_BYTES) {
      request.resume();
      return send(response, 413, { error: 'El catálogo es demasiado grande.' });
    }

    let catalog;
    try {
      const body = JSON.parse(await readBody(request));
      catalog = validateCatalog(catalogFromSaveBody(body));
    } catch (error) {
      return send(response, error.status || 400, { error: error.status ? error.message : `Catálogo inválido: ${error.message}` });
    }

    const job = writeQueue.then(async () => {
      const current = await readFile(catalogPath);
      if (etag(current) !== previousRevision) return null;
      catalog.updatedAt = new Date().toISOString();
      const contents = `${JSON.stringify(catalog, null, 2)}\n`;
      const temporaryPath = `${catalogPath}.${randomBytes(8).toString('hex')}.tmp`;
      await writeFile(temporaryPath, contents, { encoding: 'utf8', flag: 'wx' });
      try {
        await rename(temporaryPath, catalogPath);
      } catch (error) {
        await unlink(temporaryPath).catch((cleanupError) => console.error('No se pudo quitar el archivo temporal.', cleanupError));
        throw error;
      }
      return { catalog, revision: etag(Buffer.from(contents)) };
    });
    writeQueue = job.then(() => undefined, () => undefined);
    const result = await job;
    if (!result) {
      return send(response, 409, { error: 'El catálogo cambió en otra ventana. Descargá tus cambios antes de recargar.' });
    }
    return send(response, 200, { catalog: result.catalog, mode: 'local' }, undefined, { ETag: result.revision, 'X-Catalog-Mode': 'local' });
  }

  async function saveImage(request, response, slug) {
    if (request.headers.origin !== `http://${request.headers.host}`) {
      return send(response, 403, { error: 'Origen no permitido.' });
    }
    if ((request.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'image/webp') {
      return send(response, 415, { error: 'La imagen debe enviarse como WebP.' });
    }
    if (Number(request.headers['content-length']) > MAX_UPLOAD_BYTES) {
      request.resume();
      return send(response, 413, { error: 'La imagen pesa más de 1 MB.' });
    }
    let bytes;
    try {
      bytes = await readBuffer(request, MAX_UPLOAD_BYTES, 'La imagen pesa más de 1 MB.');
      checkImageUpload(slug, bytes);
    } catch (error) {
      return send(response, error.status || 400, { error: error.message });
    }
    const file = uploadedImageFile(slug, createHash('sha256').update(bytes).digest('hex'));
    const target = join(base, 'assets', 'products', file);
    const existing = await readFile(target).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (existing && !existing.equals(bytes)) {
      return send(response, 409, { error: 'Ya existe otra imagen con ese nombre. Probá de nuevo.' });
    }
    if (!existing) {
      await mkdir(join(base, 'assets', 'products'), { recursive: true });
      const temporaryPath = `${target}.${randomBytes(8).toString('hex')}.tmp`;
      await writeFile(temporaryPath, bytes, { flag: 'wx' });
      try {
        await rename(temporaryPath, target);
      } catch (error) {
        await unlink(temporaryPath).catch((cleanupError) => console.error('No se pudo quitar el archivo temporal.', cleanupError));
        throw error;
      }
    }
    return send(response, existing ? 200 : 201, { path: uploadedImagePath(file), mode: 'local' });
  }

  async function serveStatic(request, response, pathname) {
    if (pathname === '/admin') {
      response.writeHead(308, { Location: '/admin/' });
      return response.end();
    }
    const mapped = pathname === '/' ? '/index.html' : pathname === '/admin/' ? '/admin/index.html' : pathname;
    const allowed = mapped === '/index.html' || mapped === '/creditos.html' ||
      mapped === '/data/catalog.json' || mapped === '/data/helados.json' || mapped === '/data/atribuciones-imagenes.txt' ||
      /^\/admin\/(?:index\.html|admin\.css|admin\.js)$/.test(mapped) ||
      /^\/css\/[a-zA-Z0-9_-]+\.css$/.test(mapped) ||
      /^\/js\/(?:[a-zA-Z0-9_-]+\.js|lib\/[a-zA-Z0-9_-]+\.js)$/.test(mapped) ||
      /^\/assets\/(?:img|products)\/[a-zA-Z0-9_-]+\.(?:svg|png|jpe?g|webp)$/.test(mapped);
    if (!allowed) return send(response, 404, 'No encontrado', 'text/plain; charset=utf-8');
    const file = mapped === '/data/catalog.json' ? resolve(catalogPath)
      : mapped === '/data/helados.json' ? resolve(heladosPath)
      : resolve(base, `.${mapped}`);
    const relativePath = relative(base, file);
    if (!['/data/catalog.json', '/data/helados.json'].includes(mapped) && (relativePath.startsWith(`..${sep}`) || relativePath === '..')) {
      return send(response, 403, 'Prohibido', 'text/plain; charset=utf-8');
    }
    try {
      const data = await readFile(file);
      return send(response, 200, request.method === 'HEAD' ? '' : data, TYPES[extname(file).toLowerCase()] || 'application/octet-stream');
    } catch (error) {
      if (error.code === 'ENOENT') return send(response, 404, 'No encontrado', 'text/plain; charset=utf-8');
      throw error;
    }
  }

  return createServer(async (request, response) => {
    try {
      if (!/^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i.test(request.headers.host || '')) {
        return send(response, 403, { error: 'Host no permitido.' });
      }
      const requestUrl = new URL(request.url, 'http://localhost');
      const pathname = decodeURIComponent(requestUrl.pathname);
      if (pathname === '/api/upload') {
        if (request.method === 'PUT') return await saveImage(request, response, requestUrl.searchParams.get('name'));
        return send(response, 405, { error: 'Método no permitido.' });
      }
      if (pathname === '/api/catalog') {
        if (request.method === 'GET') {
          const contents = await readFile(catalogPath);
          return send(response, 200, contents, undefined, { ETag: etag(contents), 'X-Catalog-Mode': 'local' });
        }
        if (request.method === 'PUT') return await saveCatalog(request, response);
        return send(response, 405, { error: 'Método no permitido.' });
      }
      if (pathname === '/api/helados') {
        if (request.method === 'GET') {
          const contents = await readFile(heladosPath);
          return send(response, 200, contents, undefined, { ETag: etag(contents), 'X-Catalog-Mode': 'local' });
        }
        if (request.method === 'PUT') return await saveHelados(request, response);
        return send(response, 405, { error: 'Método no permitido.' });
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return send(response, 405, 'Método no permitido', 'text/plain; charset=utf-8');
      }
      return await serveStatic(request, response, pathname);
    } catch (error) {
      console.error('Error en el servidor local.', error);
      if (!response.headersSent) send(response, 500, { error: 'Error del servidor local.' });
      else response.destroy(error);
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || process.env.PORT || 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Puerto inválido.');
  const server = createLocalServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Tienda: http://127.0.0.1:${port}/`);
    console.log(`Administración: http://127.0.0.1:${port}/admin/`);
    console.log('El servidor solo escucha en este equipo.');
  });
}
