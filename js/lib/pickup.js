export function normalizePickupDetails(details) {
  const result = {};
  for (const [key, label] of [['name', 'Nombre de quien retira'], ['dock', 'Muelle'], ['river', 'Río']]) {
    const value = typeof details?.[key] === 'string' ? details[key].trim() : '';
    if (!value || value.length > 100 || /[\r\n]/.test(value)) {
      throw new Error(`Completá ${label} con un texto de hasta 100 caracteres.`);
    }
    result[key] = value;
  }
  return result;
}
