export function normalizePickupDetails(details) {
  const result = {};
  for (const [key, label] of [['name', 'Nombre de quien retira'], ['dock', 'Muelle'], ['river', 'Río']]) {
    const value = typeof details?.[key] === 'string' ? details[key].trim() : '';
    if (!value || value.length > 100 || /[\r\n]/.test(value)) {
      throw new Error(`Completá ${label} con un texto de hasta 100 caracteres.`);
    }
    result[key] = value;
  }
  const mapsUrl = typeof details?.mapsUrl === 'string' ? details.mapsUrl.trim() : '';
  if (mapsUrl) {
    let url;
    try {
      url = new URL(mapsUrl);
    } catch {
      throw new Error('Ingresá un enlace válido de Google Maps.');
    }
    const googleHost = /^(www\.|maps\.)?google\.com(\.ar)?$/.test(url.hostname);
    const mapsLink = url.hostname === 'maps.app.goo.gl' ||
      (url.hostname === 'goo.gl' && url.pathname.startsWith('/maps/')) ||
      (googleHost && (url.hostname.startsWith('maps.') || /^\/maps(?:\/|$)/.test(url.pathname)));
    if (url.protocol !== 'https:' || url.username || url.password || !mapsLink || mapsUrl.length > 2048) {
      throw new Error('Usá un enlace HTTPS de Google Maps (google.com/maps o maps.app.goo.gl).');
    }
  }
  result.mapsUrl = mapsUrl;
  return result;
}
