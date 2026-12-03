import { isSafeImagePath, validateCatalog as validateStoreCatalog } from './catalog.js';
import { normalizeText, parsePriceInput, slugify } from './format.js';

export { isSafeImagePath };

export function compareCategories(a, b) {
  return a.localeCompare(b, 'es-AR', { sensitivity: 'base' });
}

export function productCategory(_name, category) {
  return String(category ?? '').replace(/\s+/g, ' ').trim();
}

export function productKey(name, category, brand = '') {
  return [name, category, brand].map(normalizeText).join('\u0000');
}

export function generateId(name, usedIds) {
  const base = (slugify(name) || 'producto').slice(0, 100);
  let id = base;
  let suffix = 2;
  while (usedIds.has(id)) id = `${base}-${suffix++}`;
  usedIds.add(id);
  return id;
}

export function catalogProducts(data) {
  const products = Array.isArray(data) ? data : data?.products;
  return Array.isArray(products) ? products.map((product) => ({ ...product })) : products;
}

export function buildCatalog(products, template) {
  if (!template) throw new Error('No se pudo cargar el catálogo de origen.');
  const categories = [...template.categories];
  for (const product of products) {
    if (product.category && !categories.includes(product.category)) categories.push(product.category);
  }
  return validateStoreCatalog({ ...template, categories, products });
}

export function validateAdminCatalog(products, template, prices = new Map()) {
  const errors = [];
  const warnings = [];
  const ids = new Set();
  const keys = new Set();
  for (const [index, product] of products.entries()) {
    const label = product?.name || product?.id || `#${index + 1}`;
    const add = (list, message) => list.push({ index, id: product?.id, label, message });
    try {
      const price = prices.has(product.id) ? parsePriceInput(prices.get(product.id)) : product.price;
      buildCatalog([{ ...product, price }], template);
      if (price === null) add(warnings, 'Sin precio: se publica como "Precio a consultar".');
    } catch (error) {
      add(errors, error.message);
    }
    if (ids.has(product.id)) add(errors, `ID duplicado "${product.id}".`);
    ids.add(product.id);
    const key = productKey(product.name, product.category, product.brand);
    if (keys.has(key)) add(warnings, 'Nombre, marca y categoría repetidos.');
    keys.add(key);
    if ((product.image || product.imageGallery?.length) && product.imageRightsApproved === false) {
      add(warnings, 'Fotos sin autorización confirmada; no se mostrarán en el sitio.');
    }
  }
  if (!products.length) warnings.push({ index: -1, message: 'El catálogo no tiene productos.' });
  if (products.length && !products.some((product) => product.active !== false)) {
    warnings.push({ index: -1, message: 'No hay productos activos.' });
  }
  return { valid: errors.length === 0, errors, warnings };
}

