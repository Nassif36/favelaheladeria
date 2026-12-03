export const MAX_QUANTITY = 500;
export const MAX_FLAVORS = 8;

function normalizeOptions(options) {
  if (!Array.isArray(options) || options.length > MAX_FLAVORS ||
      options.some((option) => typeof option !== 'string' || !option.trim() || option.length > 100)) {
    throw new Error('Las opciones del producto son inválidas.');
  }
  const normalized = options.map((option) => option.trim());
  if (new Set(normalized).size !== normalized.length) throw new Error('No se pueden repetir las opciones.');
  return normalized;
}

export function createCart({ storage, key, onError = (message, error) => console.warn(message, error) }) {
  const listeners = new Set();

  function load() {
    if (!storage) return [];
    try {
      const saved = storage.getItem(key);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      if (parsed?.version !== 1 || !Array.isArray(parsed.items)) throw new Error('Formato de pedido inválido.');
      const ids = new Set();
      return parsed.items.map((item) => {
        if (!item || typeof item.id !== 'string' || !item.id ||
            !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
          throw new Error('El pedido guardado contiene datos inválidos.');
        }
        const options = normalizeOptions(Object.hasOwn(item, 'options') ? item.options : []);
        const identity = `${item.id}\u0000${JSON.stringify(options)}`;
        if (ids.has(identity)) throw new Error('El pedido guardado contiene productos repetidos.');
        ids.add(identity);
        return { id: item.id, quantity: item.quantity, ...(options.length ? { options } : {}) };
      });
    } catch (error) {
      onError('No se pudo recuperar el pedido guardado en este navegador.', error);
      return [];
    }
  }

  let items = load();

  function notify() {
    listeners.forEach((listener) => listener());
  }

  function commit() {
    if (storage) {
      try {
        storage.setItem(key, JSON.stringify({ version: 1, items }));
      } catch (error) {
        onError('No se pudo guardar el pedido en este navegador.', error);
      }
    }
    notify();
  }

  function validateProduct(product) {
    if (!product || typeof product.id !== 'string' || !product.id) throw new Error('Producto inválido.');
  }

  function findItem(id, options = []) {
    const identity = JSON.stringify(normalizeOptions(options));
    return items.find((item) => item.id === id && JSON.stringify(item.options ?? []) === identity);
  }

  const api = {
    get items() { return items.map((item) => ({ ...item, ...(item.options ? { options: [...item.options] } : {}) })); },
    get count() { return items.length; },
    get totalUnits() { return items.reduce((total, item) => total + item.quantity, 0); },
    get(id, options = []) {
      const item = findItem(id, options);
      return item ? { ...item, ...(item.options ? { options: [...item.options] } : {}) } : null;
    },
    isEmpty() { return items.length === 0; },

    add(product, quantity = 1, options = []) {
      if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error('La cantidad debe ser un entero positivo.');
      validateProduct(product);
      const normalizedOptions = normalizeOptions(options);
      if (product.maxFlavors && normalizedOptions.length > product.maxFlavors) {
        throw new Error(`Esta presentación permite hasta ${product.maxFlavors} sabores.`);
      }
      const limit = MAX_QUANTITY;
      const current = findItem(product.id, normalizedOptions);
      const requested = (current?.quantity ?? 0) + quantity;
      const next = Math.min(requested, limit);
      const changed = !current || current.quantity !== next;
      if (current) current.quantity = next;
      else items.push({ id: product.id, quantity: next, ...(normalizedOptions.length ? { options: normalizedOptions } : {}) });
      if (changed) commit();
      return { quantity: next, limited: requested > limit, limit };
    },

    setQuantity(product, quantity, options = []) {
      if (!Number.isSafeInteger(quantity) || quantity < 0) throw new Error('Ingresá una cantidad entera de unidades.');
      validateProduct(product);
      const normalizedOptions = normalizeOptions(options);
      const limit = MAX_QUANTITY;
      if (quantity === 0) {
        api.remove(product.id, normalizedOptions);
        return { quantity: 0, limited: false, limit };
      }
      const item = findItem(product.id, normalizedOptions);
      if (!item) throw new Error('El producto no está en el pedido.');
      const next = Math.min(quantity, limit);
      if (next !== item.quantity) {
        item.quantity = next;
        commit();
      }
      return { quantity: next, limited: quantity > limit, limit };
    },

    remove(id, options = []) {
      const normalizedOptions = normalizeOptions(options);
      const identity = JSON.stringify(normalizedOptions);
      const next = items.filter((item) => item.id !== id || JSON.stringify(item.options ?? []) !== identity);
      if (next.length !== items.length) {
        items = next;
        commit();
      }
    },

    clear() {
      if (items.length) {
        items = [];
        commit();
      }
    },

    syncWithCatalog(products) {
      const byId = new Map(products.map((product) => [product.id, product]));
      let removed = 0;
      items = items.filter((item) => {
        const product = byId.get(item.id);
        if (!product || (product.maxFlavors && item.options?.length > product.maxFlavors)) {
          removed += 1;
          return false;
        }
        return true;
      });
      if (removed) commit();
      return { removed };
    },

    reload(products) {
      items = load();
      if (products) {
        const result = api.syncWithCatalog(products);
        if (!result.removed) notify();
        return result;
      }
      notify();
      return { removed: 0 };
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
  };

  return api;
}
