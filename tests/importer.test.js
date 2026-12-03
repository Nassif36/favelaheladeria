import test from 'node:test';
import assert from 'node:assert/strict';
import { exportProductsCsv, prepareCsvImport, prepareJsonImport } from '../js/lib/importer.js';

const credit = {
  author: 'Autora', productUrl: 'https://example.com/producto', imageUrl: 'https://example.com/original.jpg',
  license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', changes: '', illustrative: false
};
const catalog = {
  schemaVersion: 1, source: 'Inventario', sourceExportedAt: '2026-11-11', updatedAt: null,
  categories: ['Almacén'],
  products: [
    { id: 'yerba', name: 'Yerba, suave', brand: 'Marca', category: 'Almacén', price: 250.5,
      image: 'assets/products/yerba.jpg', imageGallery: ['assets/products/extra.jpg'], imageRightsApproved: true, stock: 0, credit },
    { id: 'arroz', name: '=Arroz', brand: "'Marca", category: 'Almacén', price: null, image: null, credit: null }
  ]
};

test('CSV exportado vuelve a importar fotos, créditos y valores sin alterar el stock previo', () => {
  for (const delimiter of [',', ';']) {
    const csv = exportProductsCsv(catalog.products, delimiter);
    assert.match(csv, /'=Arroz/);
    const result = prepareCsvImport(catalog, csv);
    assert.deepEqual(result.errors, []);
    assert.equal(result.added, 0);
    assert.deepEqual(result.catalog.products, catalog.products);
  }
});

test('CSV combina por nombre y categoría sin inventar marca o borrar productos ausentes', () => {
  const result = prepareCsvImport(catalog, 'producto;categoria;precio\r\nYerba, suave;Almacén;1.250,50\r\n');
  assert.deepEqual(result.errors, []);
  assert.equal(result.updated, 1);
  assert.equal(result.catalog.products.length, 2);
  assert.equal(result.catalog.products[0].price, 1250.5);
  assert.equal(result.catalog.products[0].brand, 'Marca');
  assert.equal(result.catalog.products[0].stock, 0);
  assert.deepEqual(result.missing.map((product) => product.id), ['arroz']);
  assert.equal(result.catalog.products[1].active, undefined);
});

test('cambiar imagen mediante CSV revoca autorización y no traslada créditos anteriores', () => {
  const original = { ...catalog, products: [{ ...catalog.products[0], imageRightsApproved: true }] };
  const csv = exportProductsCsv(original.products).replace('assets/products/yerba.jpg', 'https://example.com/nueva.jpg');
  const result = prepareCsvImport(original, csv);
  assert.deepEqual(result.errors, []);
  assert.equal(result.catalog.products[0].imageRightsApproved, false);
  assert.equal(result.catalog.products[0].credit, null);
  assert.equal(result.warnings.length, 1);
});

test('CSV importa la galería independientemente de la foto principal y revoca autorización', () => {
  const original = { ...catalog, products: [{ ...catalog.products[0], imageRightsApproved: true }] };
  const csv = 'id,producto,categoria,galeria_imagenes\n"yerba","Yerba, suave",Almacén,"[""https://example.com/otra.jpg""]"\n';
  const result = prepareCsvImport(original, csv);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.catalog.products[0].imageGallery, ['https://example.com/otra.jpg']);
  assert.equal(result.catalog.products[0].imageRightsApproved, false);
  assert.deepEqual(result.catalog.products[0].credit, credit);
});

test('CSV inválido informa errores sin aceptar filas ambiguas', () => {
  assert.throws(() => prepareCsvImport(catalog, 'producto,categoria\n\"sin cerrar,Almacén'), /sin cerrar/);
  const duplicate = { ...catalog, products: [...catalog.products, { ...catalog.products[0], id: 'otra', brand: 'Otra' }] };
  const result = prepareCsvImport(duplicate, 'producto,categoria,precio\n\"Yerba, suave\",Almacén,1000\n');
  assert.match(result.errors[0], /varios registros/);
  const ignored = prepareCsvImport(catalog, 'producto,categoria,precio,sin_stock\nNuevo,Almacén,1000,si\n', () => 'nuevo');
  assert.match(ignored.warnings[0], /sin_stock/);
});

test('JSON combina por ID y reemplaza solo cuando se solicita', () => {
  const imported = structuredClone(catalog);
  imported.products = [{ ...imported.products[0], price: 600 }];
  delete imported.products[0].stock;
  const merged = prepareJsonImport(catalog, imported);
  assert.equal(merged.catalog.products.length, 2);
  assert.equal(merged.catalog.products[0].price, 600);
  assert.equal(merged.catalog.products[0].stock, 0);
  const replaced = prepareJsonImport(catalog, imported, 'replace');
  assert.equal(replaced.catalog.products.length, 1);
  assert.equal(replaced.removed, 1);
});
