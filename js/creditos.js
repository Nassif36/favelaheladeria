import { validateCatalog } from './lib/catalog.js';
import { escapeHtml } from './lib/format.js';

const status = document.querySelector('[data-credit-status]');
const list = document.querySelector('[data-credit-list]');

try {
  const response = await fetch('data/catalog.json', { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const catalog = validateCatalog(await response.json());
  const products = catalog.products.filter((product) => product.credit);
  list.innerHTML = products.map(({ name, credit }) => {
    const links = [
      credit.productUrl && `<a href="${escapeHtml(credit.productUrl)}" target="_blank" rel="noopener noreferrer">Fuente</a>`,
      credit.imageUrl && `<a href="${escapeHtml(credit.imageUrl)}" target="_blank" rel="noopener noreferrer">Imagen original</a>`,
      credit.licenseUrl && `<a href="${escapeHtml(credit.licenseUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(credit.license || 'Licencia')}</a>`
    ].filter(Boolean).join(' · ');
    return `<li><h2>${escapeHtml(name)}</h2><p>${escapeHtml(credit.author)}${credit.author && links ? ' · ' : ''}${links}
      ${credit.changes ? `<br>${escapeHtml(credit.changes)}` : ''}
      ${credit.illustrative && !credit.changes.toLowerCase().includes('ilustrativa') ? '<br>Foto ilustrativa.' : ''}</p></li>`;
  }).join('');
  status.textContent = `${products.length} productos con créditos de imagen.`;
} catch (error) {
  console.error('No se pudieron cargar los créditos.', error);
  status.textContent = 'No se pudieron cargar los créditos. Revisá que el servidor esté en funcionamiento.';
}
