import { validateCatalog } from './catalog.js';
import { normalizeGithubRevision } from './catalog-revision.js';

export function readAdminDraft(raw, mode) {
  const draft = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!draft || typeof draft !== 'object') throw new Error('El borrador tiene un formato inválido.');
  const catalog = validateCatalog(draft.catalog);
  if (!draft.prices || typeof draft.prices !== 'object' || Array.isArray(draft.prices) ||
      typeof draft.token !== 'string' || (draft.baseRevision !== null && typeof draft.baseRevision !== 'string')) {
    throw new Error('El borrador tiene un formato inválido.');
  }
  const prices = new Map();
  for (const product of catalog.products) {
    const value = draft.prices[product.id];
    if (typeof value !== 'string' || value.length > 100) throw new Error('El borrador contiene un precio inválido.');
    prices.set(product.id, value);
  }
  return {
    catalog,
    prices,
    baseRevision: mode === 'github' ? normalizeGithubRevision(draft.baseRevision) || draft.baseRevision : draft.baseRevision,
    token: draft.token,
    savedAt: draft.savedAt
  };
}
