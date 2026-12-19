import { formatMoney } from './format.js';
import { normalizePickupDetails } from './pickup.js?v=20261203';

export function buildOrderMessage(items, productsById, businessName = 'Heladería Favela', pickupDetails = null) {
  if (!items.length) throw new Error('Agregá productos antes de preparar la consulta.');
  let pricedSubtotal = 0;
  let missingPrices = false;
  const lines = items.map((item) => {
    const product = productsById.get(item.id);
    if (!product) throw new Error('El pedido contiene un producto que no está en el catálogo.');
    const price = product.price === null
      ? 'precio a consultar'
      : formatMoney(product.price);
    if (product.price === null) missingPrices = true;
    else pricedSubtotal += product.price * item.quantity;
    const options = item.options?.length ? ` · Gustos: ${item.options.join(', ')}` : '';
    const quantity = item.quantity > 1 ? `${item.quantity} × ` : '';
    return `- ${product.name}: ${quantity}${price}${options}`;
  });
  const subtotal = pricedSubtotal > 0
    ? `${missingPrices ? 'Subtotal parcial estimado de productos con precio' : 'Subtotal estimado'}: ${formatMoney(pricedSubtotal)}`
    : '';
  const pickup = pickupDetails ? normalizePickupDetails(pickupDetails) : null;
  return [
    '¡Hola! Quiero consultar por estos helados y extras:',
    ...(pickup ? [
      '',
      `Nombre de quien retira: ${pickup.name}`,
      `Muelle: ${pickup.dock}`,
      `Río: ${pickup.river}`,
      'Compartiré mi ubicación por WhatsApp para coordinar la entrega.'
    ] : []),
    '',
    ...lines,
    ...(subtotal ? ['', subtotal] : []),
    '',
    'El pedido no reserva productos y queda sujeto a confirmación de disponibilidad.',
    `Consulta preparada desde ${businessName}.`
  ].join('\n');
}

export function buildWhatsAppUrl(number, message) {
  const digits = String(number ?? '').replace(/\D/g, '');
  if (!/^\d{10,15}$/.test(digits)) throw new Error('El WhatsApp de la tienda no está configurado correctamente.');
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
