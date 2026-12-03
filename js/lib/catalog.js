const IMAGE_PATH = /^assets\/products\/[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp)$/;
const PRODUCT_ID = /^[a-zA-Z0-9_-]{1,120}$/;

export function isSafeImagePath(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\u0000-\u001f]/.test(value)) return false;
  if (IMAGE_PATH.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function getPublicProducts(catalog) {
  return catalog.products.filter((product) => product.active !== false);
}

export function catalogFromSaveBody(body) {
  return body && typeof body === 'object' && body.schemaVersion !== 1 && Object.hasOwn(body, 'catalog')
    ? body.catalog : body;
}

function requireText(value, label, maxLength, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > maxLength || (!allowEmpty && !value.trim())) {
    throw new Error(`${label} inválido.`);
  }
  return value.trim();
}

function optionalUrl(value, label) {
  const text = requireText(value ?? '', label, 2048, true);
  if (!text) return '';
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error(`${label} inválida.`);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error(`${label} debe usar HTTPS sin credenciales.`);
  }
  return text;
}

function validateCredit(value) {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Crédito de imagen inválido.');
  }
  if (typeof value.illustrative !== 'boolean') throw new Error('Indicación de foto ilustrativa inválida.');
  return {
    ...value,
    author: requireText(value.author ?? '', 'Autor de imagen', 300, true),
    productUrl: optionalUrl(value.productUrl, 'URL del producto'),
    imageUrl: optionalUrl(value.imageUrl, 'URL de la imagen'),
    license: requireText(value.license ?? '', 'Licencia', 150, true),
    licenseUrl: optionalUrl(value.licenseUrl, 'URL de la licencia'),
    changes: requireText(value.changes ?? '', 'Cambios de imagen', 1000, true),
    illustrative: value.illustrative
  };
}

export function validateCatalog(input) {
  if (!input || typeof input !== 'object' || input.schemaVersion !== 1 ||
      !Array.isArray(input.categories) || !Array.isArray(input.products)) {
    throw new Error('El catálogo no tiene un formato válido.');
  }

  const categories = input.categories.map((name) => requireText(name, 'Categoría', 120));
  if (new Set(categories).size !== categories.length) throw new Error('Hay categorías repetidas.');
  const ids = new Set();
  const products = input.products.map((product) => {
    if (!product || typeof product !== 'object' || Array.isArray(product)) {
      throw new Error('Hay un producto inválido.');
    }
    const id = requireText(product.id, 'Identificador', 120);
    if (!PRODUCT_ID.test(id) || ids.has(id)) throw new Error('Hay identificadores inválidos o repetidos.');
    ids.add(id);
    const category = requireText(product.category, 'Categoría', 120);
    if (!categories.includes(category)) throw new Error(`Categoría desconocida: ${category}.`);
    const image = product.image;
    if (image !== null && !isSafeImagePath(image)) {
      throw new Error('Ruta de imagen inválida.');
    }
    if (Object.hasOwn(product, 'imageGallery') &&
        (!Array.isArray(product.imageGallery) || product.imageGallery.length > 50 ||
          product.imageGallery.some((entry) => !isSafeImagePath(entry)))) {
      throw new Error('Galería de imágenes inválida.');
    }
    const price = product.price;
    if (price !== null && (typeof price !== 'number' || !Number.isFinite(price) || price <= 0 ||
        !Number.isSafeInteger(Math.round(price * 100)) || Math.abs(price * 100 - Math.round(price * 100)) > 0.00001)) {
      throw new Error('Hay un precio inválido.');
    }
    for (const field of ['active', 'imageRightsApproved']) {
      if (Object.hasOwn(product, field) && typeof product[field] !== 'boolean') {
        throw new Error(`El campo ${field} debe ser verdadero o falso.`);
      }
    }
    return {
      ...product,
      id,
      name: requireText(product.name, 'Nombre', 200),
      brand: requireText(product.brand ?? '', 'Marca', 120, true),
      category,
      image,
      ...(Object.hasOwn(product, 'imageGallery') ? { imageGallery: [...product.imageGallery] } : {}),
      price,
      ...(Object.hasOwn(product, 'stock') ? { stock: product.stock } : {}),
      ...(Object.hasOwn(product, 'active') ? { active: product.active } : {}),
      ...(Object.hasOwn(product, 'imageRightsApproved') ? { imageRightsApproved: product.imageRightsApproved } : {}),
      credit: validateCredit(product.credit)
    };
  });

  return {
    ...input,
    schemaVersion: 1,
    source: requireText(input.source, 'Fuente', 200),
    sourceExportedAt: requireText(input.sourceExportedAt, 'Fecha de origen', 80),
    updatedAt: input.updatedAt === null ? null : requireText(input.updatedAt, 'Fecha de actualización', 80),
    categories,
    products
  };
}
