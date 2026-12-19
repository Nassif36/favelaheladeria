import { validateHelados } from '../../js/lib/helados.js';
import { normalizeGithubRevision } from '../../js/lib/catalog-revision.js';

const FILE_PATH = 'data/helados.json';
const MAX_BODY_BYTES = 1024 * 1024;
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

function configuration(env) {
  if (!env?.ADMIN_PASSWORD || !env?.GITHUB_TOKEN || !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(env.GITHUB_REPO || '')) {
    throw new Error('Configurá ADMIN_PASSWORD, GITHUB_TOKEN y GITHUB_REPO en Cloudflare Pages.');
  }
  const branch = env.GITHUB_BRANCH || 'main';
  if (!branch.trim() || /[\u0000-\u0020]/.test(branch) || branch.length > 200) {
    throw new Error('La rama GITHUB_BRANCH no es válida.');
  }
  return { branch, base: `https://api.github.com/repos/${env.GITHUB_REPO}` };
}

async function sameSecret(left, right) {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(left)),
    crypto.subtle.digest('SHA-256', encoder.encode(right))
  ]);
  let difference = 0;
  const first = new Uint8Array(a);
  const second = new Uint8Array(b);
  for (let index = 0; index < first.length; index += 1) difference |= first[index] ^ second[index];
  return difference === 0;
}

function readPassword(authorization) {
  if (authorization.length > 4096 || !authorization.startsWith('Basic ')) return '';
  try {
    const value = new TextDecoder().decode(
      Uint8Array.from(atob(authorization.slice(6)), (character) => character.charCodeAt(0))
    );
    return value.startsWith('admin:') ? value.slice(6) : '';
  } catch {
    return '';
  }
}

function client(env, config, fetchImpl) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    'User-Agent': 'favela-heladeria-admin',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  return {
    async read() {
      const response = await fetchImpl(`${config.base}/contents/${FILE_PATH}?ref=${encodeURIComponent(config.branch)}`, { headers, redirect: 'manual' });
      if (!response.ok) throw new Error(`GitHub respondió ${response.status} al leer los helados.`);
      const entry = await response.json();
      if (!SHA.test(entry.sha || '') || !entry.content || entry.encoding !== 'base64') {
        throw new Error('GitHub no informó una versión válida de los datos.');
      }
      const text = new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(atob(entry.content.replace(/\s/g, '')), (character) => character.charCodeAt(0))
      );
      return { sha: entry.sha, catalog: validateHelados(JSON.parse(text)) };
    },
    write(content, sha) {
      const bytes = new TextEncoder().encode(content);
      let binary = '';
      for (let index = 0; index < bytes.length; index += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
      }
      return fetchImpl(`${config.base}/contents/${FILE_PATH}`, {
        method: 'PUT',
        redirect: 'manual',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'Actualizar sabores y precios de Heladería Favela',
          content: btoa(binary),
          sha,
          branch: config.branch
        })
      });
    }
  };
}

async function readBody(request) {
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY_BYTES) {
    throw Object.assign(new Error('Los datos son demasiado grandes.'), { status: 413 });
  }
  if (!request.body) throw Object.assign(new Error('Faltan los datos de helados.'), { status: 400 });
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_BODY_BYTES) throw Object.assign(new Error('Los datos son demasiado grandes.'), { status: 413 });
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export async function handleRead(env, fetchImpl = fetch) {
  try {
    const config = configuration(env);
    const { sha, catalog } = await client(env, config, fetchImpl).read();
    const revision = normalizeGithubRevision(`"${sha}"`);
    return json(200, catalog, { ETag: revision, 'X-Catalog-Revision': revision, 'X-Catalog-Mode': 'github' });
  } catch (error) {
    return json(503, { error: error.message });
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
  const password = readPassword(request.headers.get('authorization') || '');
  if (!password || !(await sameSecret(password, env.ADMIN_PASSWORD))) {
    return json(401, { error: 'Contraseña incorrecta.' });
  }
  if ((request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
    return json(415, { error: 'Los datos deben enviarse como JSON.' });
  }
  const revision = normalizeGithubRevision(request.headers.get('if-match') || '');
  if (!revision) return json(428, { error: 'Falta la versión; recargá la página.' });
  let catalog;
  try {
    catalog = validateHelados(JSON.parse(await readBody(request)));
  } catch (error) {
    return json(error.status || 400, { error: error.status ? error.message : `Datos inválidos: ${error.message}` });
  }

  try {
    const github = client(env, config, fetchImpl);
    const current = await github.read();
    if (normalizeGithubRevision(`"${current.sha}"`) !== revision) {
      return json(409, { error: 'Los datos cambiaron desde que empezaste a editar.' });
    }
    catalog.updatedAt = new Date().toISOString();
    const response = await github.write(`${JSON.stringify(catalog, null, 2)}\n`, current.sha);
    if (response.status === 409) {
      return json(409, { error: 'GitHub rechazó el guardado porque los datos cambiaron. Conservá el borrador y volvé a cargar los helados.' });
    }
    if (!response.ok) {
      return json(502, { error: `GitHub respondió ${response.status} al guardar los helados. Revisá los permisos del token y la rama.` });
    }
    const result = await response.json();
    if (!SHA.test(result?.content?.sha || '')) {
      return json(502, { error: 'GitHub recibió el guardado, pero no informó la nueva versión. Recargá los helados antes de reintentar.' });
    }
    const nextRevision = normalizeGithubRevision(`"${result.content.sha}"`);
    return json(200, { catalog, mode: 'github' }, {
      ETag: nextRevision,
      'X-Catalog-Revision': nextRevision,
      'X-Catalog-Mode': 'github'
    });
  } catch (error) {
    console.error('No se pudieron guardar los helados.', error.message);
    return json(502, { error: 'No se pudo completar el guardado. Conservá el borrador e intentá nuevamente.' });
  }
}

export const onRequestGet = ({ env }) => handleRead(env);
export const onRequestPut = ({ request, env }) => handleSave(request, env);
