import { validateCatalog } from './catalog.js';
import { parseCsv, toCsv } from './csv.js';
import { normalizeText, parsePriceInput } from './format.js';

const aliases = {
  id: ['id', 'sku', 'codigo'],
  name: ['producto', 'nombre', 'name', 'title'],
  brand: ['marca', 'brand'],
  category: ['categoria', 'category', 'rubro'],
  price: ['precio', 'price', 'precio_unidad', 'precio_por_unidad'],
  image: ['imagen', 'image', 'image_url', 'foto'],
  imageGallery: ['galeria_imagenes', 'image_gallery'],
  active: ['activo', 'active', 'visible'],
  imageRightsApproved: ['imagen_autorizada', 'image_rights_approved'],
  author: ['autor', 'image_author'],
  productUrl: ['fuente', 'image_product_url'],
  imageUrl: ['imagen_original', 'image_original_url'],
  license: ['licencia', 'image_license'],
  licenseUrl: ['enlace_licencia', 'image_license_url'],
  changes: ['cambios', 'image_changes'],
  illustrative: ['foto_ilustrativa', 'image_illustrative'],
  csvFormat: ['csv_formato']
};
const creditFields = ['author', 'productUrl', 'imageUrl', 'license', 'licenseUrl', 'changes', 'illustrative'];
const headers = [
  'id', 'producto', 'marca', 'categoria', 'precio', 'imagen', 'galeria_imagenes', 'activo', 'imagen_autorizada',
  'autor', 'fuente', 'imagen_original', 'licencia', 'enlace_licencia', 'cambios', 'foto_ilustrativa', 'csv_formato'
];
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const labels = {
  name: 'nombre', brand: 'marca', category: 'categoría', price: 'precio', image: 'imagen', imageGallery: 'galería',
  active: 'visibilidad', imageRightsApproved: 'autorización de imagen', credit: 'créditos'
};

function describeChanges(before, after) {
  return Object.entries(labels).filter(([field]) => !same(before[field] ?? null, after[field] ?? null))
    .map(([field, label]) => {
      if (field !== 'price') return label;
      const oldPrice = before.price === null ? 'a consultar' : String(before.price);
      const newPrice = after.price === null ? 'a consultar' : String(after.price);
      return `precio: ${oldPrice} → ${newPrice}`;
    });
}

function booleanValue(value, label) {
  const normalized = normalizeText(value);
  if (!normalized) return undefined;
  if (['si', 'true', '1', 'yes'].includes(normalized)) return true;
  if (['no', 'false', '0'].includes(normalized)) return false;
  throw new Error(`${label}: usá sí o no.`);
}

function categoryName(categories, value) {
  const name = value.trim();
  return categories.find((category) => normalizeText(category) === normalizeText(name)) || name;
}

export function exportProductsCsv(products, delimiter = ',') {
  const rows = products.map((product) => {
    const credit = product.credit;
    const bool = (value) => value === undefined ? '' : value ? 'si' : 'no';
    return [
      product.id, product.name, product.brand, product.category, product.price ?? '', product.image ?? '',
      product.imageGallery?.length ? JSON.stringify(product.imageGallery) : '',
      bool(product.active), bool(product.imageRightsApproved), credit?.author ?? '', credit?.productUrl ?? '',
      credit?.imageUrl ?? '', credit?.license ?? '', credit?.licenseUrl ?? '', credit?.changes ?? '',
      credit ? bool(credit.illustrative) : '', 'favela-1'
    ];
  });
  return `\uFEFF${toCsv([headers, ...rows], delimiter)}`;
}

export function prepareCsvImport(catalog, text, createId = () => crypto.randomUUID()) {
  const { rows } = parseCsv(text);
  if (rows.length < 2) throw new Error('El CSV no contiene productos.');
  const columns = {};
  const unknownHeaders = [];
  rows[0].forEach((header, index) => {
    const normalized = normalizeText(header).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const field = Object.keys(aliases).find((key) => aliases[key].includes(normalized));
    if (field && Object.hasOwn(columns, field)) throw new Error(`La columna ${header} está repetida.`);
    if (field) columns[field] = index;
    else if (header.trim()) unknownHeaders.push(header.trim());
  });
  if (!Object.hasOwn(columns, 'name') || !Object.hasOwn(columns, 'category')) {
    throw new Error('El CSV necesita las columnas producto y categoria.');
  }
  const products = catalog.products.map((product) => ({ ...product }));
  const categories = [...catalog.categories];
  const byId = new Map(products.map((product) => [product.id, product]));
  const touched = new Set();
  const errors = [];
  const warnings = unknownHeaders.length ? [`Columnas no reconocidas (no se importan): ${unknownHeaders.join(', ')}.`] : [];
  const changes = [];
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  for (let index = 1; index < rows.length; index += 1) {
    const row = rows[index];
    try {
      if (row.length > rows[0].length) throw new Error('La fila tiene más columnas que el encabezado.');
      const format = Object.hasOwn(columns, 'csvFormat') ? String(row[columns.csvFormat] ?? '') : '';
      const read = (field) => {
        let value = String(row[columns[field]] ?? '');
        if (['favela-1', 'hornero-1'].includes(format) && value.startsWith("'")) value = value.slice(1);
        return value.trim();
      };
      const has = (field) => Object.hasOwn(columns, field);
      const name = read('name');
      const category = categoryName(categories, read('category'));
      if (!name || !category) throw new Error('El producto y la categoría son obligatorios.');
      const id = has('id') ? read('id') : '';
      const brand = has('brand') ? read('brand') : '';
      let existing = id ? byId.get(id) : null;
      if (!id) {
        const candidates = products.filter((product) =>
          normalizeText(product.name) === normalizeText(name) &&
          normalizeText(product.category) === normalizeText(category) &&
          (!has('brand') || normalizeText(product.brand) === normalizeText(brand)));
        if (candidates.length > 1) throw new Error('El producto coincide con varios registros; incluí su ID.');
        existing = candidates[0];
      }
      const productId = existing?.id || id || createId();
      if (touched.has(productId)) throw new Error('El producto aparece más de una vez en el archivo.');
      touched.add(productId);
      const next = {
        ...(existing || { id: productId, brand: '', image: null, price: null, credit: null }),
        name,
        category
      };
      if (has('brand')) next.brand = brand;
      if (has('price')) next.price = parsePriceInput(read('price'));
      let changedImage = false;
      let changedGallery = false;
      if (has('image')) {
        const image = read('image') || null;
        if (image !== next.image) {
          changedImage = true;
          next.image = image;
          next.credit = null;
          if (image) next.imageRightsApproved = false;
          else delete next.imageRightsApproved;
        }
      }
      if (has('imageGallery')) {
        const raw = read('imageGallery');
        let gallery;
        try {
          gallery = raw ? JSON.parse(raw) : [];
        } catch {
          throw new Error('La galería debe ser una lista JSON de rutas o URLs.');
        }
        if (!Array.isArray(gallery)) throw new Error('La galería debe ser una lista JSON de rutas o URLs.');
        changedGallery = !same(gallery, next.imageGallery || []);
        if (gallery.length) next.imageGallery = gallery;
        else delete next.imageGallery;
        if (changedGallery && !existing && gallery.length) next.imageRightsApproved = false;
      }
      for (const field of ['active', 'imageRightsApproved']) {
        if (!has(field)) continue;
        const value = booleanValue(read(field), field === 'active' ? 'Activo' : 'Imagen autorizada');
        if (value !== undefined) next[field] = value;
      }
      if (creditFields.some(has)) {
        const credit = { author: '', productUrl: '', imageUrl: '', license: '', licenseUrl: '', changes: '', illustrative: false, ...(next.credit || {}) };
        for (const field of creditFields) {
          if (!has(field)) continue;
          credit[field] = field === 'illustrative' ? booleanValue(read(field), 'Foto ilustrativa') ?? false : read(field);
        }
        next.credit = creditFields.some((field) => credit[field]) ? credit : null;
      }
      if ((changedImage || changedGallery) && existing) {
        if (next.image || next.imageGallery?.length) next.imageRightsApproved = false;
        else delete next.imageRightsApproved;
        if (changedImage && same(next.credit, existing.credit)) next.credit = null;
        warnings.push(`Fila ${index + 1}: se cambiaron fotos; revisá sus créditos y autorización.`);
      }
      const preparedCategories = categories.includes(category) ? categories : [...categories, category];
      const valid = validateCatalog({ ...catalog, categories: preparedCategories, products: [next] }).products[0];
      if (!categories.includes(category)) categories.push(category);
      if (existing) {
        const position = products.findIndex((product) => product.id === existing.id);
        products[position] = valid;
        byId.set(existing.id, valid);
        if (same(existing, valid)) unchanged += 1;
        else {
          updated += 1;
          changes.push({ name: valid.name, kind: 'actualizado', fields: describeChanges(existing, valid) });
        }
      } else {
        products.push(valid);
        byId.set(valid.id, valid);
        added += 1;
        changes.push({ name: valid.name, kind: 'nuevo', fields: [] });
      }
    } catch (error) {
      errors.push(`Fila ${index + 1}: ${error.message}`);
    }
  }
  const missing = catalog.products.filter((product) => product.active !== false && !touched.has(product.id));
  return { catalog: validateCatalog({ ...catalog, categories, products }), added, updated, unchanged, errors, warnings, changes, missing };
}

export function prepareJsonImport(current, input, mode = 'merge') {
  const imported = validateCatalog(input);
  if (!['merge', 'replace'].includes(mode)) throw new Error('Modo de importación inválido.');
  const byId = new Map(current.products.map((product) => [product.id, product]));
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  const changes = [];
  for (const product of imported.products) {
    const old = byId.get(product.id);
    if (!old) {
      added += 1;
      changes.push({ name: product.name, kind: 'nuevo', fields: [] });
    }
    else if (same(old, product)) unchanged += 1;
    else {
      updated += 1;
      changes.push({ name: product.name, kind: 'actualizado', fields: describeChanges(old, product) });
    }
  }
  if (mode === 'replace') {
    const importedIds = new Set(imported.products.map((product) => product.id));
    return { catalog: imported, added, updated, unchanged, removed: current.products.filter((product) => !importedIds.has(product.id)).length, changes };
  }
  const products = current.products.map((product) => ({ ...product }));
  const positions = new Map(products.map((product, index) => [product.id, index]));
  for (const product of imported.products) {
    const index = positions.get(product.id);
    if (index === undefined) products.push(product);
    else {
      const existing = products[index];
      const merged = { ...existing, ...product };
      if ((merged.image !== existing.image || !same(merged.imageGallery || [], existing.imageGallery || [])) &&
          !Object.hasOwn(product, 'imageRightsApproved')) {
        if (merged.image || merged.imageGallery?.length) merged.imageRightsApproved = false;
        else delete merged.imageRightsApproved;
      }
      products[index] = merged;
    }
  }
  const categories = [...current.categories];
  for (const category of imported.categories) if (!categories.includes(category)) categories.push(category);
  return { catalog: validateCatalog({ ...current, categories, products }), added, updated, unchanged, removed: 0, changes };
}
