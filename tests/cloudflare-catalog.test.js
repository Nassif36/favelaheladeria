import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { handleRead, handleSave } from '../functions/api/catalog.js';
import { handleUpload } from '../functions/api/upload.js';
import { loadAdminCatalog, passwordAuthorization } from '../js/lib/admin-api.js';
import { catalogRevision } from '../js/lib/catalog-revision.js';

const env = { ADMIN_PASSWORD: 'clave-de-prueba', GITHUB_TOKEN: 'token-de-prueba', GITHUB_REPO: 'owner/repo' };
const firstSha = 'a'.repeat(40);
const nextSha = 'b'.repeat(40);
const catalog = {
  schemaVersion: 1, source: 'Inventario', sourceExportedAt: '2026-11-11', updatedAt: null,
  categories: ['Almacén'],
  products: [{ id: 'yerba', name: 'Yerba', brand: '', category: 'Almacén', price: null, image: null, credit: null }]
};

function fakeGitHub({ blob = false, conflict = false, initialCatalog = catalog } = {}) {
  let sha = firstSha;
  let contents = JSON.stringify(initialCatalog);
  let writes = 0;
  const calls = [];
  async function fetchImpl(url, options = {}) {
    calls.push({ url, method: options.method || 'GET' });
    assert.equal(options.headers.Authorization, 'Bearer token-de-prueba');
    assert.equal(options.redirect, 'manual');
    if (options.method === 'PUT') {
      if (conflict) return Response.json({ message: 'Conflict' }, { status: 409 });
      const body = JSON.parse(options.body);
      assert.equal(body.sha, sha);
      assert.equal(body.branch, 'main');
      contents = Buffer.from(body.content, 'base64').toString('utf8');
      sha = writes++ === 0 ? nextSha : 'd'.repeat(40);
      return Response.json({ content: { sha }, commit: { sha: 'c'.repeat(40) } }, { status: 200 });
    }
    if (url.includes('/git/blobs/')) {
      return Response.json({ sha, encoding: 'base64', content: Buffer.from(contents).toString('base64') });
    }
    return Response.json({
      sha,
      encoding: blob ? 'none' : 'base64',
      content: blob ? '' : Buffer.from(contents).toString('base64')
    });
  }
  return { fetchImpl, calls, get catalog() { return JSON.parse(contents); } };
}

function saveRequest(value, { password = 'clave-de-prueba', revision = `"${firstSha}"`, origin = 'https://tienda.example' } = {}) {
  return new Request('https://tienda.example/api/catalog', {
    method: 'PUT',
    headers: {
      Origin: origin,
      Authorization: `Bearer ${password}`,
      'Content-Type': 'application/json',
      'If-Match': revision
    },
    body: JSON.stringify(value)
  });
}

test('Cloudflare lee el catálogo actual y su versión, incluso mediante blobs grandes', async () => {
  const github = fakeGitHub({ blob: true });
  const response = await handleRead(env, github.fetchImpl);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('etag'), `"${firstSha}"`);
  assert.equal(response.headers.get('x-catalog-revision'), `"${firstSha}"`);
  assert.equal(response.headers.get('x-catalog-mode'), 'github');
  assert.deepEqual(await response.json(), catalog);
  assert.equal(github.calls.length, 2);
  assert.match(github.calls[1].url, /\/git\/blobs\//);
});

test('Cloudflare exige configuración, mismo origen y contraseña antes de consultar GitHub', async () => {
  const github = fakeGitHub();
  assert.equal((await handleRead({}, github.fetchImpl)).status, 503);
  assert.equal((await handleSave(saveRequest(catalog, { origin: 'https://otro.example' }), env, github.fetchImpl)).status, 403);
  assert.equal((await handleSave(saveRequest(catalog, { password: 'incorrecta' }), env, github.fetchImpl)).status, 401);
  assert.equal(github.calls.length, 0);
});

test('la contraseña admite caracteres Unicode en la cabecera de autorización', async () => {
  const password = 'contraseña con ñ y 🐦';
  const github = fakeGitHub();
  const request = new Request('https://tienda.example/api/catalog', {
    method: 'PUT',
    headers: {
      Origin: 'https://tienda.example', Authorization: passwordAuthorization(password),
      'Content-Type': 'application/json', 'If-Match': `"${firstSha}"`
    },
    body: JSON.stringify(catalog)
  });
  assert.equal((await handleSave(request, { ...env, ADMIN_PASSWORD: password }, github.fetchImpl)).status, 200);
});

test('Cloudflare guarda con versión atómica y no expone secretos', async () => {
  const github = fakeGitHub();
  const changed = structuredClone(catalog);
  changed.products[0].name = 'Yerba mate';
  changed.products[0].price = 1250.5;
  const response = await handleSave(saveRequest(changed), env, github.fetchImpl);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('etag'), `"${nextSha}"`);
  assert.equal(response.headers.get('x-catalog-revision'), `"${nextSha}"`);
  const result = await response.json();
  assert.equal(result.mode, 'github');
  assert.equal(result.catalog.products[0].name, 'Yerba mate');
  assert.equal(github.catalog.products[0].price, 1250.5);
  assert.ok(github.catalog.updatedAt);
  assert.doesNotMatch(JSON.stringify(result), /token-de-prueba|clave-de-prueba/);
});

test('un borrador existente con ETag débil puede guardarse sin perder el control de conflictos', async () => {
  const github = fakeGitHub();
  const firstSave = await handleSave(saveRequest(catalog, { revision: `W/"${firstSha}"` }), env, github.fetchImpl);
  assert.equal(firstSave.status, 200);
  assert.equal(github.calls.filter((call) => call.method === 'PUT').length, 1);
  const staleSave = await handleSave(saveRequest(catalog, { revision: `W/"${firstSha}"` }), env, github.fetchImpl);
  assert.equal(staleSave.status, 409);
  assert.equal(github.calls.filter((call) => call.method === 'PUT').length, 1);
});

test('acepta el contrato del admin de referencia sin omitir conflictos de versión', async () => {
  const github = fakeGitHub();
  const body = { baseUpdatedAt: null, force: false, catalog };
  assert.equal((await handleSave(saveRequest(body, { revision: `W/"${firstSha}"` }), env, github.fetchImpl)).status, 200);
  assert.equal((await handleSave(saveRequest({ ...body, force: true }, { revision: `"${firstSha}"` }), env, github.fetchImpl)).status, 409);
  assert.equal(github.calls.filter((call) => call.method === 'PUT').length, 1);
});

test('el contrato anterior conserva una propiedad catalog entre los metadatos', async () => {
  const github = fakeGitHub();
  const value = { ...catalog, catalog: { nota: 'conservar' } };
  const response = await handleSave(saveRequest(value), env, github.fetchImpl);
  assert.equal(response.status, 200);
  assert.deepEqual(github.catalog.catalog, { nota: 'conservar' });
});

test('el primer guardado y el siguiente conservan un catálogo real aunque se debilite el ETag', async () => {
  const initialCatalog = JSON.parse(await readFile(new URL('../data/catalog.json', import.meta.url), 'utf8'));
  initialCatalog.updatedAt = null;
  const github = fakeGitHub({ initialCatalog });
  const firstRead = await handleRead(env, github.fetchImpl);
  firstRead.headers.set('etag', `W/"${firstSha}"`);
  firstRead.headers.delete('x-catalog-revision');
  const loaded = await loadAdminCatalog(async () => firstRead);
  assert.equal(loaded.revision, `"${firstSha}"`);
  assert.equal(loaded.catalog.products.length, initialCatalog.products.length);

  const edited = structuredClone(loaded.catalog);
  edited.products[0].price = 1234.5;
  const firstSave = await handleSave(saveRequest(edited, { revision: loaded.revision }), env, github.fetchImpl);
  assert.equal(firstSave.status, 200);
  firstSave.headers.set('etag', `W/"${nextSha}"`);
  const revision = catalogRevision(firstSave, 'github');
  assert.equal(revision, `"${nextSha}"`);
  const saved = (await firstSave.json()).catalog;
  const comparable = structuredClone(saved);
  comparable.updatedAt = null;
  comparable.products[0].price = initialCatalog.products[0].price;
  assert.deepEqual(comparable, initialCatalog);

  const secondRead = await handleRead(env, github.fetchImpl);
  secondRead.headers.set('etag', 'W/"etag-modificado-por-proxy"');
  const reloaded = await loadAdminCatalog(async () => secondRead);
  assert.equal(reloaded.revision, revision);
  assert.equal(reloaded.catalog.products[0].price, 1234.5);
  reloaded.catalog.products[0].price = 2345.5;
  const secondSave = await handleSave(saveRequest(reloaded.catalog, { revision: reloaded.revision }), env, github.fetchImpl);
  assert.equal(secondSave.status, 200);
  assert.equal(secondSave.headers.get('x-catalog-revision'), `"${'d'.repeat(40)}"`);
  assert.equal(github.catalog.products[0].price, 2345.5);
});

test('versiones malformadas no se aceptan como condición de guardado', async () => {
  const github = fakeGitHub();
  for (const revision of ['*', firstSha, `W/"${firstSha}", "${firstSha}"`, `W/"${firstSha}-gzip"`]) {
    const result = await handleSave(saveRequest(catalog, { revision }), env, github.fetchImpl);
    assert.equal(result.status, 400);
  }
  assert.equal(github.calls.length, 0);
});

test('Cloudflare conserva el borrador cuando hay conflictos o datos inválidos', async () => {
  const github = fakeGitHub();
  assert.equal((await handleSave(saveRequest(catalog, { revision: `"${nextSha}"` }), env, github.fetchImpl)).status, 409);
  assert.equal(github.calls.filter((call) => call.method === 'PUT').length, 0);
  const invalid = structuredClone(catalog);
  invalid.products[0].price = -1;
  assert.equal((await handleSave(saveRequest(invalid), env, github.fetchImpl)).status, 400);
  const racing = fakeGitHub({ conflict: true });
  assert.equal((await handleSave(saveRequest(catalog), env, racing.fetchImpl)).status, 409);
});

test('Cloudflare rechaza cuerpos grandes antes de escribir en GitHub', async () => {
  const github = fakeGitHub();
  const request = new Request('https://tienda.example/api/catalog', {
    method: 'PUT',
    headers: {
      Origin: 'https://tienda.example', Authorization: 'Bearer clave-de-prueba',
      'Content-Type': 'application/json', 'If-Match': `"${firstSha}"`
    },
    body: 'x'.repeat(4 * 1024 * 1024 + 1)
  });
  assert.equal((await handleSave(request, env, github.fetchImpl)).status, 413);
  assert.equal(github.calls.length, 0);
});

test('Cloudflare sube imágenes WebP a GitHub con contraseña y sin repetirlas', async () => {
  const webp = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAUAAAAdQjyLXo/+BiOh/AAA=', 'base64');
  const hash = createHash('sha256').update(webp).digest('hex').slice(0, 12);
  const calls = [];
  let stored = false;
  async function fetchImpl(url, options = {}) {
    calls.push({ url, method: options.method || 'GET', body: options.body });
    assert.equal(options.headers.Authorization, 'Bearer token-de-prueba');
    if (options.method === 'PUT') {
      stored = true;
      return Response.json({ content: { sha: nextSha } }, { status: 201 });
    }
    return stored ? Response.json({ sha: nextSha }) : Response.json({ message: 'Not Found' }, { status: 404 });
  }
  const upload = (body, { name = 'yerba', password = 'clave-de-prueba', origin = 'https://tienda.example', type = 'image/webp' } = {}) =>
    handleUpload(new Request(`https://tienda.example/api/upload?name=${name}`, {
      method: 'PUT',
      headers: { Origin: origin, Authorization: `Bearer ${password}`, 'Content-Type': type },
      body
    }), env, fetchImpl);

  assert.equal((await upload(webp, { password: 'incorrecta' })).status, 401);
  assert.equal((await upload(webp, { origin: 'https://otro-sitio.example' })).status, 403);
  assert.equal((await upload(webp, { type: 'image/png' })).status, 415);
  assert.equal((await upload(Buffer.from('no es una imagen'))).status, 415);
  assert.equal((await upload(webp, { name: 'Yerba%20Mate' })).status, 400);
  assert.equal((await upload(Buffer.alloc(1024 * 1024 + 1))).status, 413);
  assert.equal((await handleUpload(new Request('https://tienda.example/api/upload?name=yerba'), {}, fetchImpl)).status, 503);
  assert.equal(calls.length, 0);

  const created = await upload(webp);
  assert.equal(created.status, 201);
  const path = `assets/products/yerba-${hash}.webp`;
  assert.deepEqual(await created.json(), { path, mode: 'github' });
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, new RegExp(`/contents/${path}\\?ref=main$`));
  assert.equal(calls[1].method, 'PUT');
  const written = JSON.parse(calls[1].body);
  assert.equal(written.branch, 'main');
  assert.deepEqual(Buffer.from(written.content, 'base64'), webp);

  assert.equal((await upload(webp)).status, 200);
  assert.equal(calls.filter((call) => call.method === 'PUT').length, 1);
});
