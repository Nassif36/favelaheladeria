const ITEM_ID = /^[a-zA-Z0-9_-]{1,120}$/;

function text(value, label, maxLength = 120) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new Error(`${label} inválido.`);
  }
  return value.trim();
}

function price(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 ||
      !Number.isSafeInteger(Math.round(value * 100)) ||
      Math.abs(value * 100 - Math.round(value * 100)) > 0.00001) {
    throw new Error(`${label} inválido.`);
  }
  return value;
}

function active(value, label) {
  if (value !== undefined && typeof value !== 'boolean') {
    throw new Error(`${label} inválido.`);
  }
  return value;
}

function item(value, kind) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Hay un ${kind} inválido.`);
  }
  const result = {
    ...value,
    id: text(value.id, `Identificador de ${kind}`),
    name: text(value.name, `Nombre de ${kind}`, 200),
    price: price(value.price, `Precio de ${kind}`),
  };
  if (!ITEM_ID.test(result.id)) throw new Error(`Identificador de ${kind} inválido.`);
  if (Object.hasOwn(value, 'active')) result.active = active(value.active, `Estado de ${kind}`);
  else delete result.active;
  return result;
}

export function validateHelados(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.portions) ||
      !Array.isArray(input.flavors) || !Array.isArray(input.extras)) {
    throw new Error('Los datos de helados no tienen un formato válido.');
  }
  const ids = new Set();
  const items = [];
  const portions = input.portions.map((value) => {
    const portion = item(value, 'tamaño');
    if (ids.has(portion.id)) throw new Error(`Identificador repetido: ${portion.id}.`);
    ids.add(portion.id);
    portion.label = text(portion.label, 'Etiqueta del tamaño', 40);
    if (!Number.isInteger(portion.maxFlavors) || portion.maxFlavors < 1 || portion.maxFlavors > 20) {
      throw new Error(`Límite de sabores inválido para ${portion.name}.`);
    }
    items.push(portion);
    return portion;
  });
  const extras = input.extras.map((value) => {
    const extra = item(value, 'extra');
    if (ids.has(extra.id)) throw new Error(`Identificador repetido: ${extra.id}.`);
    ids.add(extra.id);
    items.push(extra);
    return extra;
  });

  const names = new Set();
  const categories = new Set();
  const flavors = input.flavors.map((group) => {
    if (!group || typeof group !== 'object' || !Array.isArray(group.names)) {
      throw new Error('Hay una categoría de sabores inválida.');
    }
    const category = text(group.category, 'Categoría de sabor', 80);
    if (categories.has(category)) throw new Error(`Categoría repetida: ${category}.`);
    categories.add(category);
    const groupNames = group.names.map((value) => text(value, 'Sabor', 120));
    for (const name of groupNames) {
      const key = name.toLocaleLowerCase('es-AR');
      if (names.has(key)) throw new Error(`Sabor repetido: ${name}.`);
      names.add(key);
    }
    return { ...group, category, names: groupNames };
  });

  if (input.disabledFlavors !== undefined && !Array.isArray(input.disabledFlavors)) {
    throw new Error('La lista de sabores deshabilitados es inválida.');
  }
  const disabledFlavors = (input.disabledFlavors || []).map((value) => text(value, 'Sabor deshabilitado', 120));
  if (new Set(disabledFlavors).size !== disabledFlavors.length ||
      disabledFlavors.some((name) => !names.has(name.toLocaleLowerCase('es-AR')))) {
    throw new Error('La lista de sabores deshabilitados es inválida o tiene repetidos.');
  }

  return {
    ...input,
    portions,
    flavors,
    extras,
    disabledFlavors,
    updatedAt: input.updatedAt === undefined || input.updatedAt === null
      ? input.updatedAt ?? null
      : text(input.updatedAt, 'Fecha de actualización', 80),
  };
}

export function publicHelados(data) {
  const disabled = new Set(data.disabledFlavors || []);
  return {
    ...data,
    portions: data.portions.filter((portion) => portion.active !== false),
    extras: data.extras.filter((extra) => extra.active !== false),
    flavors: data.flavors
      .map((group) => ({ ...group, names: group.names.filter((name) => !disabled.has(name)) }))
      .filter((group) => group.names.length),
  };
}
