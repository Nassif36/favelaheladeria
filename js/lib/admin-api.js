import { validateCatalog } from './catalog.js';
import { catalogRevision } from './catalog-revision.js';

function isJson(response) {
  return /^application\/(?:[\w.+-]*\+)?json\b/i.test(response.headers.get('content-type') || '');
}

export function passwordAuthorization(password) {
  const bytes = new TextEncoder().encode(`admin:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

export async function loadAdminCatalog(fetchImpl = fetch, { apiUrl = '../api/catalog', staticUrl = '../data/catalog.json' } = {}) {
  let warning = '';
  try {
    const response = await fetchImpl(apiUrl, { cache: 'no-store' });
    const mode = response.headers.get('x-catalog-mode');
    const revision = catalogRevision(response, mode);
    if (response.ok && isJson(response) && revision && ['local', 'github'].includes(mode)) {
      return { catalog: validateCatalog(await response.json()), revision, mode, warning: '' };
    }
    if (response.ok) {
      warning = 'La API de guardado no está disponible o no informó una versión válida.';
    } else if (isJson(response)) {
      const body = await response.json();
      warning = typeof body.error === 'string' ? body.error : `La API respondió HTTP ${response.status}.`;
    } else {
      warning = `La API de guardado no está disponible (HTTP ${response.status}).`;
    }
  } catch (error) {
    console.warn('No se pudo cargar el catálogo desde la API.', error);
    warning = 'No se pudo conectar con la API de guardado.';
  }

  const response = await fetchImpl(staticUrl, { cache: 'no-store' });
  if (!response.ok || !isJson(response)) {
    throw new Error('No se pudo cargar el catálogo publicado ni el servicio de administración.');
  }
  return {
    catalog: validateCatalog(await response.json()),
    revision: null,
    mode: 'export',
    warning: `${warning} Podés editar y exportar el JSON, pero no guardar en el servidor.`
  };
}
