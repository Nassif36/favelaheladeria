import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAdminCatalog } from '../js/lib/admin-api.js';
import { catalogRevision, normalizeGithubRevision } from '../js/lib/catalog-revision.js';

const catalog = {
  schemaVersion: 1, source: 'Inventario', sourceExportedAt: '2026-11-11', updatedAt: null,
  categories: ['Almacén'],
  products: [{ id: 'yerba', name: 'Yerba', brand: '', category: 'Almacén', price: null, image: null, credit: null }]
};

test('el admin carga la API versionada cuando está disponible', async () => {
  const revision = `"${'c'.repeat(40)}"`;
  const response = Response.json(catalog, { headers: { ETag: revision, 'X-Catalog-Mode': 'github' } });
  const result = await loadAdminCatalog(async () => response);
  assert.equal(result.mode, 'github');
  assert.equal(result.revision, revision);
  assert.equal(result.catalog.products.length, 1);
});

test('el admin normaliza la versión debilitada por la compresión de Cloudflare', async () => {
  const sha = 'a'.repeat(40);
  const response = Response.json(catalog, { headers: { ETag: `W/"${sha}"`, 'X-Catalog-Mode': 'github' } });
  const result = await loadAdminCatalog(async () => response);
  assert.equal(result.revision, `"${sha}"`);
});

test('el admin prefiere la revisión explícita cuando un proxy modifica el ETag', async () => {
  const sha = 'b'.repeat(40);
  const response = Response.json(catalog, {
    headers: { ETag: 'W/"version-comprimida"', 'X-Catalog-Revision': `"${sha}"`, 'X-Catalog-Mode': 'github' }
  });
  const result = await loadAdminCatalog(async () => response);
  assert.equal(result.revision, `"${sha}"`);
});

test('las revisiones antiguas de un borrador se comparan sin falsos conflictos', () => {
  const sha = 'a'.repeat(40);
  assert.equal(normalizeGithubRevision(`W/"${sha}"`), normalizeGithubRevision(`"${sha}"`));
  assert.notEqual(normalizeGithubRevision(`W/"${sha}"`), normalizeGithubRevision(`"${'b'.repeat(40)}"`));
  assert.equal(normalizeGithubRevision(`W/"${sha}", "${sha}"`), null);
});

test('una revisión explícita inválida no permite guardar usando otro ETag', async () => {
  const response = Response.json(catalog, {
    headers: {
      ETag: `"${'a'.repeat(40)}"`,
      'X-Catalog-Revision': 'versión inválida',
      'X-Catalog-Mode': 'github'
    }
  });
  assert.equal(catalogRevision(response, 'github'), null);
  const result = await loadAdminCatalog(async (url) => url.includes('/api/') ? response : Response.json(catalog));
  assert.equal(result.mode, 'export');
});

test('una respuesta HTML 200 sin API no deja vacío el admin', async () => {
  const fetchImpl = async (url) => url.includes('/api/')
    ? new Response('<html>sitio estático</html>', { headers: { 'Content-Type': 'text/html' } })
    : Response.json(catalog);
  const result = await loadAdminCatalog(fetchImpl);
  assert.equal(result.mode, 'export');
  assert.equal(result.catalog.products.length, 1);
  assert.match(result.warning, /no está disponible/);
});

test('API sin versión o sin configuración permite exportar y muestra la limitación', async () => {
  for (const apiResponse of [
    Response.json(catalog),
    Response.json({ error: 'Configurá las variables del servicio.' }, { status: 503 })
  ]) {
    const result = await loadAdminCatalog(async (url) => url.includes('/api/') ? apiResponse : Response.json(catalog));
    assert.equal(result.mode, 'export');
    assert.match(result.warning, /no guardar/);
  }
});
