const integerMoneyFormatter = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0
});
const decimalMoneyFormatter = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

export function formatMoney(value) {
  return (Number.isInteger(value) ? integerMoneyFormatter : decimalMoneyFormatter).format(value);
}

export function formatQuantity(value) {
  return `${value} ${value === 1 ? 'unidad' : 'unidades'}`;
}

export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function slugify(value) {
  return normalizeText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

export function parsePriceInput(value) {
  const input = String(value ?? '').trim().replace(/^\$\s*/, '').replace(/\s/g, '');
  if (!input) return null;

  let normalized;
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(input)) {
    normalized = input.replace(/\./g, '').replace(',', '.');
  } else if (/^\d+(?:[.,]\d{1,2})?$/.test(input)) {
    normalized = input.replace(',', '.');
  } else {
    throw new Error('Ingresá un precio válido, por ejemplo 1.250,50, o dejalo vacío.');
  }

  const price = Number(normalized);
  if (!(price > 0) || !Number.isSafeInteger(Math.round(price * 100))) {
    throw new Error('El precio debe ser mayor que cero; dejalo vacío si no lo conocés.');
  }
  return Math.round(price * 100) / 100;
}

