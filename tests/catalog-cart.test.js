import test from 'node:test';
import assert from 'node:assert/strict';
import { getPublicProducts, isSafeImagePath, validateCatalog } from '../js/lib/catalog.js';
import { createCart, MAX_QUANTITY } from '../js/lib/cart.js';
import { formatMoney, parsePriceInput } from '../js/lib/format.js';
import { buildOrderMessage, buildWhatsAppUrl } from '../js/lib/whatsapp.js';
import { normalizePickupDetails } from '../js/lib/pickup.js';
import { readFileSync } from 'node:fs';

function product(overrides = {}) {
  return {
    id: 'yerba-1', name: 'Yerba', brand: '', category: 'Almacén',
    image: null, price: null, stock: null, credit: null, ...overrides
  };
}

function catalog(products = [product()]) {
  return {
    schemaVersion: 1, source: 'Inventario', sourceExportedAt: '2026-11-11T13:00:00Z',
    updatedAt: null, categories: ['Almacén'], products
  };
}

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  };
}

test('el catálogo conserva datos de stock previos sin exigirlos', () => {
  const withoutStock = product({ id: 'sin-campo' });
  delete withoutStock.stock;
  const value = validateCatalog(catalog([product(), product({ id: 'anterior', stock: 0 }), withoutStock]));
  assert.equal(value.products[0].price, null);
  assert.equal(value.products[0].stock, null);
  assert.equal(value.products[1].stock, 0);
  assert.equal(Object.hasOwn(value.products[2], 'stock'), false);
  assert.equal(validateCatalog(catalog([product({ stock: 'dato anterior' })])).products[0].stock, 'dato anterior');
  const withExtras = validateCatalog({ ...catalog([product({ metadata: { fuente: 'anterior' } })]), notaAnterior: 'conservar' });
  assert.deepEqual(withExtras.products[0].metadata, { fuente: 'anterior' });
  assert.equal(withExtras.notaAnterior, 'conservar');
  assert.throws(() => validateCatalog(catalog([product({ price: 0 })])), /precio inválido/);
  assert.throws(() => validateCatalog(catalog([product({ image: '../privado.png' })])), /imagen inválida/);
  assert.throws(() => validateCatalog(catalog([product(), product()])), /repetidos/);
});

test('productos inactivos no aparecen y se validan imágenes externas y autorización', () => {
  const result = validateCatalog(catalog([
    product({ id: 'visible', image: 'https://example.com/foto.jpg?x=1', active: true }),
    product({ id: 'oculto', active: false, imageRightsApproved: false })
  ]));
  assert.deepEqual(getPublicProducts(result).map((item) => item.id), ['visible']);
  assert.equal(result.products[1].imageRightsApproved, false);
  assert.equal(isSafeImagePath('https://usuario:clave@example.com/foto.jpg'), false);
  assert.equal(isSafeImagePath('javascript:alert(1)'), false);
  assert.throws(() => validateCatalog(catalog([product({ active: 'false' })])), /active/);
  assert.throws(() => validateCatalog(catalog([product({ imageGallery: ['http://example.com/foto.jpg'] })])), /Galería/);
  assert.throws(() => validateCatalog(catalog([product({ credit: { author: '', productUrl: 'https://u:p@example.com', imageUrl: '', license: '', licenseUrl: '', changes: '', illustrative: false } })])), /credenciales/);
});

test('el precio distingue un valor desconocido de uno válido', () => {
  assert.equal(parsePriceInput(''), null);
  assert.equal(parsePriceInput('1.250,50'), 1250.5);
  assert.equal(parsePriceInput('1250.50'), 1250.5);
  assert.match(formatMoney(1250.5), /1\.250,50/);
  assert.throws(() => parsePriceInput('0'), /mayor que cero/);
  assert.throws(() => parsePriceInput('1,999'), /precio válido/);
});

test('la consulta admite precio y stock desconocidos y persiste entre recargas', () => {
  const storage = memoryStorage();
  const first = createCart({ storage, key: 'cart' });
  first.add(product());
  first.add(product(), 2);
  assert.equal(first.get('yerba-1').quantity, 3);
  const second = createCart({ storage, key: 'cart' });
  assert.equal(second.get('yerba-1').quantity, 3);
  assert.equal(second.totalUnits, 3);
  assert.deepEqual(second.syncWithCatalog([product()]), { removed: 0 });
});

test('el carrito conserva por separado presentaciones con distintos gustos', () => {
  const storage = memoryStorage();
  const helado = product({ id: 'helado-cuarto', name: 'Helado · 1/4 kg', price: 7000 });
  const first = createCart({ storage, key: 'cart' });
  first.add(helado, 1, ['Chocolate', 'Vainilla']);
  first.add(helado, 2, ['Chocolate', 'Vainilla']);
  first.add(helado, 1, ['Limón']);

  const restored = createCart({ storage, key: 'cart' });
  assert.deepEqual(restored.items, [
    { id: 'helado-cuarto', quantity: 3, options: ['Chocolate', 'Vainilla'] },
    { id: 'helado-cuarto', quantity: 1, options: ['Limón'] }
  ]);
  assert.throws(() => restored.add(helado, 1, ['Chocolate', 'Chocolate']), /repetir/);
  assert.throws(() => restored.add(helado, 1, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']), /inválidas/);
  restored.setQuantity(helado, 2, ['Limón']);
  restored.remove('helado-cuarto', ['Chocolate', 'Vainilla']);
  assert.deepEqual(restored.items, [{ id: 'helado-cuarto', quantity: 2, options: ['Limón'] }]);
});

test('el carrito respeta los límites por tamaño y conserva hasta ocho gustos al recargar', () => {
  const { portions } = JSON.parse(readFileSync(new URL('../data/helados.json', import.meta.url), 'utf8'));
  const storage = memoryStorage();
  const cart = createCart({ storage, key: 'cart' });
  const flavors = ['Chocolate', 'Vainilla', 'Limón', 'Frutilla', 'Pistacho', 'Tramontana', 'Cereza', 'Marroc', 'Granizado'];
  for (const [label, limit] of [['1/4 kg', 2], ['1/2 kg', 3], ['1 kg', 4], ['2 kg', 8]]) {
    const portion = portions.find((item) => item.label === label);
    assert.equal(portion.maxFlavors, limit);
    cart.add(portion, 1, flavors.slice(0, limit));
    assert.throws(() => cart.add(portion, 1, flavors.slice(0, limit + 1)), /permite hasta|inválidas/);
  }
  const restored = createCart({ storage, key: 'cart' });
  assert.deepEqual(restored.syncWithCatalog(portions), { removed: 0 });
  assert.deepEqual(restored.get('helado-1-kg', flavors.slice(0, 4)).options, flavors.slice(0, 4));
  const eightFlavors = flavors.slice(0, 8);
  assert.deepEqual(restored.get('helado-2-kg', eightFlavors).options, eightFlavors);
  const message = buildOrderMessage(restored.items, new Map(portions.map((portion) => [portion.id, portion])));
  assert.ok(message.includes(`Gustos: ${eightFlavors.join(', ')}`));
  restored.setQuantity(portions.find((item) => item.label === '2 kg'), 2, eightFlavors);
  assert.equal(restored.get('helado-2-kg', eightFlavors).quantity, 2);
  restored.remove('helado-2-kg', eightFlavors);
  assert.equal(restored.get('helado-2-kg', eightFlavors), null);
});

test('el carrito retira combinaciones guardadas que superan el nuevo límite', () => {
  const storage = memoryStorage({ cart: JSON.stringify({
    version: 1, items: [{ id: 'cuarto', quantity: 1, options: ['Chocolate', 'Vainilla', 'Limón'] }]
  }) });
  const cart = createCart({ storage, key: 'cart' });
  assert.deepEqual(cart.syncWithCatalog([{ id: 'cuarto', maxFlavors: 2 }]), { removed: 1 });
  assert.equal(cart.isEmpty(), true);
});

test('los datos de retiro exigen nombre, muelle y río y admiten Maps opcional', () => {
  const valid = { name: ' Prueba ', dock: ' Muelle de prueba ', river: ' Río de prueba ' };
  assert.deepEqual(normalizePickupDetails(valid), {
    name: 'Prueba', dock: 'Muelle de prueba', river: 'Río de prueba', mapsUrl: ''
  });
  for (const field of ['name', 'dock', 'river']) {
    assert.throws(() => normalizePickupDetails({ ...valid, [field]: '   ' }), /Completá/);
  }
  for (const mapsUrl of ['https://maps.app.goo.gl/ejemplo', 'https://www.google.com/maps?q=-34,-58', 'https://goo.gl/maps/ejemplo']) {
    assert.equal(normalizePickupDetails({ ...valid, mapsUrl }).mapsUrl, mapsUrl);
  }
  for (const mapsUrl of ['no-es-url', 'javascript:alert(1)', 'https://google.com.ejemplo.org/maps', 'https://www.google.com/search?q=maps']) {
    assert.throws(() => normalizePickupDetails({ ...valid, mapsUrl }), /enlace/);
  }
});

test('el carrito ignora stock anterior y solo elimina productos ausentes', () => {
  const storage = memoryStorage();
  const cart = createCart({ storage, key: 'cart' });
  const legacy = product({ stock: 0 });
  cart.add(legacy, 2);
  assert.equal(cart.add(legacy, 10).quantity, 12);
  assert.equal(createCart({ storage, key: 'cart' }).get(legacy.id).quantity, 12);
  assert.deepEqual(cart.syncWithCatalog([product({ stock: 2 })]), { removed: 0 });
  assert.equal(cart.get(legacy.id).quantity, 12);
  assert.equal(cart.setQuantity(legacy, 25).quantity, 25);
  assert.deepEqual(cart.syncWithCatalog([]), { removed: 1 });
  assert.equal(cart.isEmpty(), true);
  assert.equal(cart.add(product(), MAX_QUANTITY + 1).quantity, MAX_QUANTITY);
  assert.throws(() => cart.setQuantity(product(), 1.5), /entera/);
});

test('los errores de almacenamiento se informan', () => {
  const errors = [];
  const invalidStorage = memoryStorage({ cart: '{incorrecto' });
  const cart = createCart({ storage: invalidStorage, key: 'cart', onError: (message) => errors.push(message) });
  assert.equal(cart.isEmpty(), true);
  assert.match(errors[0], /recuperar/);
  const failing = createCart({
    storage: { getItem: () => null, setItem: () => { throw new Error('lleno'); } },
    key: 'cart',
    onError: (message) => errors.push(message)
  });
  failing.add(product());
  assert.match(errors[1], /guardar/);
});

test('una actualización de otra pestaña se reconcilia antes de notificar al carrito', () => {
  const storage = memoryStorage();
  const cart = createCart({ storage, key: 'cart' });
  let observed;
  cart.subscribe(() => { observed = cart.items; });
  storage.setItem('cart', JSON.stringify({
    version: 1,
    items: [{ id: 'yerba-1', quantity: 3 }, { id: 'producto-eliminado', quantity: 1 }]
  }));
  assert.deepEqual(cart.reload([product({ stock: 0 })]), { removed: 1 });
  assert.deepEqual(observed, [{ id: 'yerba-1', quantity: 3 }]);
});

test('WhatsApp presenta una consulta sin inventar totales ni confirmar una compra', () => {
  const unknown = product();
  const known = product({ id: 'arroz', name: 'Arroz', price: 1250, stock: 3 });
  const byId = new Map([[unknown.id, unknown], [known.id, known]]);
  const message = buildOrderMessage([{ id: unknown.id, quantity: 2 }], byId);
  assert.match(message, /precio a consultar/);
  assert.match(message, /no reserva productos/);
  assert.doesNotMatch(message, /Subtotal|\$0/);
  const mixed = buildOrderMessage([{ id: unknown.id, quantity: 1 }, { id: known.id, quantity: 2 }], byId);
  assert.match(mixed, /Subtotal parcial estimado/);
  const iceCream = product({ id: 'helado', name: 'Helado · 1/4 kg', price: 7000 });
  const iceCreamMessage = buildOrderMessage(
    [{ id: iceCream.id, quantity: 1, options: ['Chocolate', 'Vainilla'] }],
    new Map([[iceCream.id, iceCream]])
  );
  assert.match(iceCreamMessage, /Gustos: Chocolate, Vainilla/);
  assert.match(iceCreamMessage, /Subtotal estimado: \$\s*7\.000/);
  assert.doesNotMatch(iceCreamMessage, /referencia/i);
  const pickup = { name: 'Prueba', dock: 'Muelle de prueba', river: 'Río de prueba', mapsUrl: 'https://maps.app.goo.gl/ejemplo' };
  const pickupMessage = buildOrderMessage([{ id: known.id, quantity: 1 }], byId, 'Favela', pickup);
  assert.match(pickupMessage, /Nombre de quien retira: Prueba/);
  assert.match(pickupMessage, /Muelle: Muelle de prueba/);
  assert.match(pickupMessage, /Río: Río de prueba/);
  assert.match(pickupMessage, /Google Maps: https:\/\/maps.app.goo.gl\/ejemplo/);
  const withoutMaps = buildOrderMessage([{ id: known.id, quantity: 1 }], byId, 'Favela', { ...pickup, mapsUrl: '' });
  assert.doesNotMatch(withoutMaps, /Google Maps:/);
  const url = new URL(buildWhatsAppUrl('5491168936322', mixed));
  assert.equal(url.hostname, 'wa.me');
  assert.equal(url.searchParams.get('text'), mixed);
  assert.throws(() => buildWhatsAppUrl('', message), /no está configurado/);
});
