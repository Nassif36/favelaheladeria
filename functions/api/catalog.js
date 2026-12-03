import { catalogFromSaveBody, validateCatalog } from '../../js/lib/catalog.js';
import { normalizeGithubRevision } from '../../js/lib/catalog-revision.js';

const FILE_PATH = 'data/catalog.json';
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const SHA = /^[a-f0-9]{40}$/i;

export function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers
    }
  });
}

export function configuration(env) {
  if (!env?.ADMIN_PASSWORD || !env?.GITHUB_TOKEN || !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(env.GITHUB_REPO || '')) {
    throw new Error('Configurá ADMIN_PASSWORD, GITHUB_TOKEN y GITHUB_REPO en Cloudflare Pages.');
  }
  const [owner, repository] = env.GITHUB_REPO.split('/');
  if ([owner, repository].some((part) => part === '.' || part === '..')) {
    throw new Error('GITHUB_REPO debe tener el formato propietario/repositorio.');
  }
  const branch = env.GITHUB_BRANCH || 'main';
  if (typeof branch !== 'string' || !branch.trim() || branch.length > 200 || /[\u0000-\u0020]/.test(branch)) {
    throw new Error('La rama GITHUB_BRANCH no es válida.');
  }
  return { branch, base: `https://api.github.com/repos/${env.GITHUB_REPO}` };
}

export async function sameSecret(left, right) {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(left)),
    crypto.subtle.digest('SHA-256', encoder.encode(right))
  ]);
  const first = new Uint8Array(a);
  const second = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < first.length; i += 1) difference |= first[i] ^ second[i];
  return difference === 0;
}

export function readPassword(authorization) {
  if (authorization.length > 4096) return '';
  if (authorization.startsWith('Bearer ')) return authorization.slice(7);
  if (!authorization.startsWith('Basic ')) return '';
  try {
    const binary = atob(authorization.slice(6));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return value.startsWith('admin:') ? value.slice(6) : '';
  } catch {
    return '';
  }
}

function decodeBase64(value) {
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_BODY_BYTES * 4 / 3) + 100000) {
    throw new Error('El catálogo remoto supera el tamaño permitido.');
  }
  const binary = atob(value.replace(/\s/g, ''));
  if (binary.length > MAX_BODY_BYTES) throw new Error('El catálogo remoto supera el tamaño permitido.');
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function encodeBase64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function githubClient(env, config, fetchImpl) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    'User-Agent': 'favela-almacen-admin',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  return {
    async read() {
      const response = await fetchImpl(`${config.base}/contents/${FILE_PATH}?ref=${encodeURIComponent(config.branch)}`, { headers, redirect: 'manual' });
      if (!response.ok) throw new Error(`GitHub respondió ${response.status} al leer el catálogo.`);
      const entry = await response.json();
      if (!entry || !SHA.test(entry.sha || '')) throw new Error('GitHub no informó una versión válida del catálogo.');
      if (typeof entry.size === 'number' && entry.size > MAX_BODY_BYTES) {
        throw new Error('El catálogo remoto supera el tamaño permitido.');
      }
      let encoded = entry.encoding === 'base64' ? entry.content : null;
      if (!encoded) {
        const blobResponse = await fetchImpl(`${config.base}/git/blobs/${entry.sha}`, { headers, redirect: 'manual' });
        if (!blobResponse.ok) throw new Error(`GitHub respondió ${blobResponse.status} al leer el contenido.`);
        const blob = await blobResponse.json();
        if (blob.sha !== entry.sha || blob.encoding !== 'base64') throw new Error('El contenido de GitHub no coincide con su versión.');
        encoded = blob.content;
      }
      const catalog = validateCatalog(JSON.parse(decodeBase64(encoded)));
      return { sha: entry.sha, catalog };
    },
    write(content, sha) {
      return fetchImpl(`${config.base}/contents/${FILE_PATH}`, {
        method: 'PUT',
        redirect: 'manual',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'Actualizar catálogo desde Favela Almacén',
          content: encodeBase64(content),
          sha,
          branch: config.branch
        })
      });
    }
  };
}

async function readBody(request) {
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY_BYTES) {
    throw Object.assign(new Error('El catálogo es demasiado grande.'), { status: 413 });
  }
  if (!request.body) throw Object.assign(new Error('Falta el catálogo.'), { status: 400 });
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_BODY_BYTES) {
      await reader.cancel();
      throw Object.assign(new Error('El catálogo es demasiado grande.'), { status: 413 });
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export async function handleRead(env, fetchImpl = fetch) {
  let config;
  try {
    config = configuration(env);
  } catch (error) {
    return json(503, { error: error.message });
  }
  try {
    const { sha, catalog } = await githubClient(env, config, fetchImpl).read();
    const revision = normalizeGithubRevision(`"${sha}"`);
    return json(200, catalog, { ETag: revision, 'X-Catalog-Revision': revision, 'X-Catalog-Mode': 'github' });
  } catch (error) {
    console.error('No se pudo leer el catálogo desde GitHub.', error.message);
    return json(502, { error: 'No se pudo leer el catálogo desde GitHub. Revisá la configuración y los permisos.' });
  }
}

export async function handleSave(request, env, fetchImpl = fetch) {
  let config;
  try {
    config = configuration(env);
  } catch (error) {
    return json(503, { error: error.message });
  }
  if (request.headers.get('origin') !== new URL(request.url).origin) {
    return json(403, { error: 'Origen no permitido.' });
  }
  const authorization = request.headers.get('authorization') || '';
  const password = readPassword(authorization);
  if (!password || !(await sameSecret(password, env.ADMIN_PASSWORD))) {
    return json(401, { error: 'Contraseña incorrecta.' });
  }
  if ((request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
    return json(415, { error: 'El catálogo debe enviarse como JSON.' });
  }
  const requestedRevision = request.headers.get('if-match');
  if (!requestedRevision) return json(428, { error: 'Falta la versión del catálogo; recargá la página.' });
  // Cloudflare puede debilitar el ETag al comprimir, pero conserva el SHA de Git.
  const revision = normalizeGithubRevision(requestedRevision);
  if (!revision) return json(400, { error: 'La versión del catálogo no es válida.' });

  let catalog;
  try {
    const body = JSON.parse(await readBody(request));
    catalog = validateCatalog(catalogFromSaveBody(body));
  } catch (error) {
    return json(error.status || 400, { error: error.status ? error.message : `Catálogo inválido: ${error.message}` });
  }
  try {
    const client = githubClient(env, config, fetchImpl);
    const current = await client.read();
    if (normalizeGithubRevision(`"${current.sha}"`) !== revision) {
      return json(409, { error: 'El catálogo cambió desde que empezaste a editar. Conservá el borrador y revisá el conflicto.' });
    }
    catalog.updatedAt = new Date().toISOString();
    const content = `${JSON.stringify(catalog, null, 2)}\n`;
    if (new TextEncoder().encode(content).length > MAX_BODY_BYTES) {
      return json(413, { error: 'El catálogo es demasiado grande.' });
    }
    const response = await client.write(content, current.sha);
    if (response.status === 409) {
      return json(409, { error: 'El catálogo cambió en GitHub mientras se guardaba. Conservá el borrador y revisá el conflicto.' });
    }
    if (!response.ok) return json(502, { error: `GitHub respondió ${response.status} al guardar el catálogo.` });
    const result = await response.json();
    if (!SHA.test(result?.content?.sha || '')) {
      return json(502, { error: 'GitHub recibió el guardado, pero no informó su versión. Recargá y revisá el catálogo antes de reintentar.' });
    }
    const newRevision = normalizeGithubRevision(`"${result.content.sha}"`);
    return json(200, { catalog, mode: 'github', commit: result.commit?.sha || null }, {
      ETag: newRevision,
      'X-Catalog-Revision': newRevision,
      'X-Catalog-Mode': 'github'
    });
  } catch (error) {
    console.error('No se pudo guardar el catálogo en GitHub.', error.message);
    return json(502, { error: 'No se pudo completar el guardado en GitHub. Conservá el borrador y revisá el catálogo antes de reintentar.' });
  }
}

export const onRequestGet = ({ env }) => handleRead(env);
export const onRequestPut = ({ request, env }) => handleSave(request, env);
