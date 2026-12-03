import test from 'node:test';
import assert from 'node:assert/strict';
import { readAdminDraft } from '../js/lib/admin-draft.js';
import { buildCatalog, validateAdminCatalog } from '../js/lib/admin-catalog.js';

const sha = 'a'.repeat(40);
const template = {
  schemaVersion: 1, source: 'Inventario', sourceExportedAt: '2026-11-11', updatedAt: null,
  categories: ['Almacén'],
  products: [
    { id: 'yerba', name: 'Yerba', brand: 'Marca', category: 'Almacén', price: null,
      image: 'assets/products/yerba.jpg', stock: 7, credit: {
        author: 'Autora', productUrl: '', imageUrl: '', license: 'CC BY 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', changes: '', illustrative: false
      }, metadata: { origin: 'conservar' } },
    { id: 'arroz', name: 'Arroz', brand: '', category: 'Almacén', price: null, image: null, credit: null }
  ]
};

test('el borrador existente conserva una eliminación, precios y revisión débil', () => {
  const draft = {
    catalog: { ...template, products: [template.products[0]] },
    prices: { yerba: '1.250,50' }, baseRevision: `W/"${sha}"`, savedAt: '2026-11-26', token: 'token'
  };
  const recovered = readAdminDraft(JSON.stringify(draft), 'github');
  assert.equal(recovered.baseRevision, `"${sha}"`);
  assert.equal(recovered.catalog.products.length, 1);
  assert.equal(recovered.prices.get('yerba'), '1.250,50');
  assert.deepEqual(recovered.catalog.products[0].credit, template.products[0].credit);
  assert.deepEqual(recovered.catalog.products[0].metadata, { origin: 'conservar' });
});

test('precios inválidos del borrador se conservan y bloquean la publicación', () => {
  const draft = {
    catalog: { ...template, products: [template.products[0]] },
    prices: { yerba: 'texto inválido' }, baseRevision: `"${sha}"`, savedAt: '2026-11-26', token: 'token'
  };
  const recovered = readAdminDraft(draft, 'github');
  assert.equal(recovered.prices.get('yerba'), 'texto inválido');
  assert.equal(validateAdminCatalog(recovered.catalog.products, recovered.catalog, recovered.prices).valid, false);
});

test('el catálogo adaptado conserva propiedades y no impone marcas de herramientas', () => {
  const products = template.products.map((product) => ({ ...product }));
  products[0].name = 'Yerba TOTAL';
  const built = buildCatalog(products, template);
  assert.equal(built.products[0].category, 'Almacén');
  assert.deepEqual(built.products[0].credit, template.products[0].credit);
  assert.equal(built.products[0].stock, 7);
  assert.deepEqual(built.products[0].metadata, { origin: 'conservar' });
});
