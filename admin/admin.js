import { escapeHtml, normalizeText, parsePriceInput, slugify } from '../js/lib/format.js';
import { decodeCsv } from '../js/lib/csv.js';
import {
  buildCatalog, catalogProducts, compareCategories, generateId, isSafeImagePath,
  productCategory, productKey, validateAdminCatalog,
} from '../js/lib/admin-catalog.js';
import { readAdminDraft } from '../js/lib/admin-draft.js';
import { loadAdminCatalog, passwordAuthorization } from '../js/lib/admin-api.js';
import { catalogRevision } from '../js/lib/catalog-revision.js';
import { imageFileToWebp } from '../js/lib/image-convert.js';
import { uploadSlug } from '../js/lib/image-upload.js';
import { exportProductsCsv, prepareCsvImport, prepareJsonImport } from '../js/lib/importer.js';

const DRAFT_KEY = 'favela-almacen.admin.draft.v1';
const PENDING_KEY = 'favela-almacen.admin.publishing.v1';
const LEGACY_DRAFT_KEY = 'el-hornero.admin.draft.v1';
const LEGACY_PENDING_KEY = 'el-hornero.admin.publishing.v1';
const PUBLISHED_URL = '../data/catalog.json';
const SAVE_URL = '../api/catalog';
const UPLOAD_URL = '../api/upload';
// Si después de este tiempo el sitio no muestra lo guardado, se avisa que revisen el deploy.
const PUBLISH_TIMEOUT_MS = 15 * 60 * 1000;

function migrateStorageKey(currentKey, legacyKey) {
  try {
    if (localStorage.getItem(currentKey) === null) {
      const value = localStorage.getItem(legacyKey);
      if (value !== null) localStorage.setItem(currentKey, value);
    }
  } catch (error) {
    console.warn('No se pudo conservar el estado local anterior.', error);
  }
}

migrateStorageKey(DRAFT_KEY, LEGACY_DRAFT_KEY);
migrateStorageKey(PENDING_KEY, LEGACY_PENDING_KEY);

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
  products: [],
  published: null,
  template: null,
  prices: new Map(),
  revision: null,
  mode: 'export',
  conflict: false,
  draftToken: null,
  draftPersisted: false,
  draftSavedAt: null,
  draftBase: null,
  publishing: null,
  saving: false,
  filters: { query: '', category: '', status: 'all' },
  pendingImport: null,
  problems: new Map(),
};

const UPLOAD_HINT = 'Elegí una imagen de tu computadora; se convierte a WebP y se sube al sitio.';
const UPLOAD_UNAVAILABLE = 'Subir imágenes requiere el servidor local (npm run serve) o Cloudflare Pages con la API configurada.';
const uploadAvailable = () => state.mode !== 'export';

const els = {
  banner: $('[data-banner]'),
  stats: $('[data-stats]'),
  validation: $('[data-validation]'),
  rows: $('[data-rows]'),
  tableEmpty: $('[data-table-empty]'),
  filterCount: $('[data-filter-count]'),
  search: $('[data-search]'),
  filterCategory: $('[data-filter-category]'),
  filterStatus: $('[data-filter-status]'),
  categoryList: $('[data-category-list]'),
  addForm: $('[data-add-form]'),
  addError: $('[data-add-error]'),
  csvInput: $('[data-csv-input]'),
  jsonInput: $('[data-json-input]'),
  csvSeparator: $('[data-csv-separator]'),
  importDialog: $('[data-import-dialog]'),
  importBody: $('[data-import-body]'),
  importFile: $('[data-import-file]'),
  toast: $('[data-toast]'),
  warning: $('[data-mode-warning]'),
};

/* ---------- Borrador local ---------- */

function saveDraft() {
  state.draftSavedAt = new Date().toISOString();
  state.draftPersisted = false;
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw && JSON.parse(raw).token !== state.draftToken) {
      throw new Error('Otra pestaña modificó el borrador; no se sobrescribió.');
    }
    if (!raw && state.draftToken) throw new Error('Otra pestaña quitó el borrador; no se sobrescribió.');
    const token = crypto.randomUUID();
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      catalog: buildCatalog(state.products, state.template),
      prices: Object.fromEntries(state.prices),
      baseRevision: state.draftBase,
      savedAt: state.draftSavedAt,
      token,
    }));
    state.draftToken = token;
    state.draftPersisted = true;
  } catch (error) {
    console.warn('No se pudo guardar el borrador local.', error);
    toast(`${error.message} Exportá una copia antes de salir.`, 8000);
  }
  renderBanner();
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? readAdminDraft(raw, state.mode) : null;
  } catch (error) {
    console.warn('No se pudo leer el borrador local', error);
    els.warning.textContent = 'No se pudo recuperar el borrador local. El archivo guardado no fue modificado; revisá el almacenamiento del navegador.';
    els.warning.hidden = false;
    return null;
  }
}

function removeDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw && JSON.parse(raw).token !== state.draftToken) throw new Error('Otra pestaña modificó el borrador; no se eliminó.');
    localStorage.removeItem(DRAFT_KEY);
    state.draftToken = null;
  } catch (error) {
    console.warn('No se pudo quitar el borrador.', error);
    els.warning.textContent = `${error.message} Revisá el borrador antes de recargar.`;
    els.warning.hidden = false;
  }
}

function resetPrices() {
  state.prices = new Map(state.products.map((product) => [
    product.id, product.price === null ? '' : String(product.price).replace('.', ',')
  ]));
}

function prepareCatalog() {
  const products = state.products.map((product) => ({
    ...product, price: parsePriceInput(state.prices.get(product.id)),
  }));
  return buildCatalog(products, state.template);
}

async function discardDraft() {
  try {
    const current = await loadAdminCatalog();
    removeDraft();
    state.published = clone(current.catalog);
    state.template = clone(current.catalog);
    state.products = catalogProducts(current.catalog);
    state.revision = current.revision;
    state.draftBase = current.revision;
    state.mode = current.mode;
    state.conflict = false;
    state.draftSavedAt = null;
    state.draftPersisted = false;
    resetPrices();
    els.warning.textContent = current.warning;
    els.warning.hidden = !current.warning;
    refreshAll();
    toast('Se restauró el catálogo actual.');
  } catch (error) {
    console.error(error);
    toast('No se pudo cargar el catálogo actual; el borrador se conserva.', 6000);
  }
}

const clone = (v) => JSON.parse(JSON.stringify(v));

function commit() {
  saveDraft();
  recomputeProblems();
  renderSummary();
}

/* ---------- Render ---------- */

const formatDate = (iso) => (iso ? new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

function renderBanner() {
  const published = state.published;
  const parts = [];
  if (state.draftSavedAt) {
    const action = state.mode === 'github' ? 'publicarlos' : state.mode === 'local' ? 'guardarlos' : 'exportarlos';
    parts.push(`<strong>Cambios sin guardar</strong> · borrador en este navegador (${escapeHtml(formatDate(state.draftSavedAt))}) — revisá los cambios antes de ${action}.`);
    if (state.conflict) {
      parts.push('<br><strong class="warn">Atención:</strong> el catálogo publicado cambió después de iniciar este borrador.');
    }
  } else if (state.publishing) {
    parts.push(`<strong>Guardado</strong> ${escapeHtml(formatDate(state.publishing.savedAt))} · Cloudflare Pages está publicando la nueva versión; puede tardar uno o dos minutos.`);
  } else if (published) {
    const label = state.mode === 'local' ? 'local' : 'publicado';
    parts.push(`Editando el catálogo ${label} (actualizado ${escapeHtml(formatDate(published.updatedAt))}).`);
  } else {
    parts.push('<strong class="warn">No se pudo leer data/catalog.json.</strong> Podés empezar importando un CSV.');
  }
  els.banner.innerHTML = parts.join('');
  els.banner.hidden = false;
  els.banner.classList.toggle('is-draft', Boolean(state.draftSavedAt));
  els.banner.classList.toggle('is-publishing', !state.draftSavedAt && Boolean(state.publishing));
}

function recomputeProblems() {
  const report = validateAdminCatalog(state.products, state.template, state.prices);
  state.report = report;
  state.problems = new Map();
  const add = (index, type, message) => {
    const id = state.products[index]?.id;
    if (id === undefined) return;
    if (!state.problems.has(id)) state.problems.set(id, { errors: [], warnings: [] });
    state.problems.get(id)[type].push(message);
  };
  report.errors.forEach((e) => e.index >= 0 && add(e.index, 'errors', e.message));
  report.warnings.forEach((w) => w.index >= 0 && add(w.index, 'warnings', w.message));
}

function renderSummary() {
  const total = state.products.length;
  const active = state.products.filter((p) => p.active !== false).length;
  const unpriced = state.products.filter((p) => !(state.prices.get(p.id) || '').trim()).length;
  const categories = new Set(state.products.map((p) => slugify(p.category))).size;
  els.stats.innerHTML = [
    ['Productos', total], ['Activos', active], ['Inactivos', total - active], ['Sin precio', unpriced], ['Categorías', categories],
  ].map(([label, n]) => `<div class="stat"><span>${label}</span><strong>${n}</strong></div>`).join('');

  const { errors = [], warnings = [] } = state.report || {};
  if (!errors.length && !warnings.length) {
    els.validation.innerHTML = '<p class="ok">✓ Catálogo válido, listo para exportar.</p>';
    return;
  }
  const list = (items, cls) => items.slice(0, 50).map((i) => `<li class="${cls}">${i.label ? `<strong>${escapeHtml(i.label)}</strong>: ` : ''}${escapeHtml(i.message)}</li>`).join('');
  els.validation.innerHTML = `
    <details ${errors.length ? 'open' : ''}>
      <summary>
        ${errors.length ? `<span class="err">✕ ${errors.length} error${errors.length > 1 ? 'es' : ''} (bloquean la exportación)</span>` : '<span class="ok">✓ Sin errores</span>'}
        ${warnings.length ? `<span class="warn">⚠ ${warnings.length} advertencia${warnings.length > 1 ? 's' : ''}</span>` : ''}
      </summary>
      <ul class="problem-list">${list(errors, 'err')}${list(warnings, 'warn')}</ul>
      ${errors.length + warnings.length > 100 ? '<p>Se muestran los primeros problemas. Usá el filtro "Con problemas".</p>' : ''}
    </details>`;
}

function allCategories() {
  const names = new Map((state.template?.categories || []).map((name) => [slugify(name), name]));
  state.products.forEach((p) => { if (!names.has(slugify(p.category))) names.set(slugify(p.category), p.category); });
  return [...names.values()].sort(compareCategories);
}

function renderCategoryOptions() {
  const cats = allCategories();
  els.categoryList.innerHTML = cats.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
  const current = els.filterCategory.value;
  els.filterCategory.innerHTML = '<option value="">Todas las categorías</option>'
    + cats.map((c) => `<option value="${escapeHtml(slugify(c))}">${escapeHtml(c)}</option>`).join('');
  els.filterCategory.value = cats.some((c) => slugify(c) === current) ? current : '';
}

function visibleProducts() {
  const tokens = normalizeText(state.filters.query).split(' ').filter(Boolean);
  return state.products.filter((p) => {
    if (state.filters.category && slugify(p.category) !== state.filters.category) return false;
    const status = state.filters.status;
    if (status === 'active' && p.active === false) return false;
    if (status === 'inactive' && p.active !== false) return false;
    if (status === 'unpriced' && (state.prices.get(p.id) || '').trim()) return false;
    if (status === 'errors' && !state.problems.get(p.id)?.errors.length) return false;
    if (!tokens.length) return true;
    const haystack = normalizeText(`${p.name} ${p.brand || ''} ${p.category} ${p.id} ${p.source?.fuente || ''} ${p.source?.codigo_fuente || ''} ${p.source?.id_fuente || ''}`);
    return tokens.every((t) => haystack.includes(t));
  });
}

function sourceDetails(source) {
  if (!source?.fuente) return '';
  const fields = [
    ['Producto original', source.producto_origen], ['Código', source.codigo_fuente],
    ['ID de origen', source.id_fuente], ['Precio de origen', source.precio_origen],
    ['Precio de lista de origen', source.precio_lista_origen], ['Moneda', source.moneda],
    ['Precio sin IVA', source.precio_sin_iva], ['Compra mínima', source.cantidad_minima_origen],
    ['Disponibilidad', source.disponibilidad_origen], ['Categorías de origen', source.categorias_origen],
    ['Extracción', source.fecha_extraccion], ['Verificación de imagen', source.verificacion_imagen],
    ['Verificación de galería', source.verificacion_galeria],
  ].filter(([, value]) => value);
  const sourceUrl = source.url_origen || '';
  const link = /^https:\/\//i.test(sourceUrl) && isSafeImagePath(sourceUrl)
    ? `<a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">Abrir fuente ↗</a>` : '';
  return `<details class="source-details"><summary>Origen: ${escapeHtml(source.fuente)}</summary>
    ${fields.map(([label, value]) => `<p><strong>${label}:</strong> ${escapeHtml(value)}</p>`).join('')}
    ${link}</details>`;
}

function rowHtml(p) {
  const problems = state.problems.get(p.id);
  const messages = problems ? [...problems.errors, ...problems.warnings] : [];
  const cls = problems?.errors.length ? 'has-error' : problems?.warnings.length ? 'has-warning' : '';
  const id = escapeHtml(p.id);
  return `
    <tr data-id="${id}" class="${cls}${p.active !== false ? '' : ' is-inactive'}">
      <td class="col-check"><input type="checkbox" data-field="active" ${p.active !== false ? 'checked' : ''} aria-label="Activo: ${escapeHtml(p.name)}"></td>
      <td class="col-name">
        <input type="text" data-field="name" value="${escapeHtml(p.name)}" maxlength="200" aria-label="Nombre de ${escapeHtml(p.name)}">
        ${messages.length ? `<p class="row-msg">${messages.map(escapeHtml).join(' · ')}</p>` : ''}
        ${sourceDetails(p.source)}
      </td>
      <td class="col-brand"><input type="text" data-field="brand" value="${escapeHtml(p.brand || '')}" maxlength="120" aria-label="Marca de ${escapeHtml(p.name)}"></td>
      <td class="col-cat"><input type="text" data-field="category" value="${escapeHtml(p.category)}" list="category-list" aria-label="Categoría"></td>
      <td class="col-price"><input type="text" inputmode="decimal" maxlength="100" data-field="price" value="${escapeHtml(state.prices.get(p.id) || '')}" placeholder="A consultar" aria-label="Precio de ${escapeHtml(p.name)}"></td>
      <td class="col-img">
        <input type="text" data-field="image" value="${escapeHtml(p.image || '')}" placeholder="Sin imagen" aria-label="Imagen principal">
        <label class="btn file-btn upload-btn" title="${uploadAvailable() ? UPLOAD_HINT : UPLOAD_UNAVAILABLE}">Subir imagen…<input type="file" accept="image/*" data-upload ${uploadAvailable() ? '' : 'disabled'} aria-label="Subir imagen de ${escapeHtml(p.name)}"></label>
        <label class="image-rights"><input type="checkbox" data-field="imageRightsApproved" ${p.imageRightsApproved === true ? 'checked' : ''} ${p.image || p.imageGallery?.length ? '' : 'disabled'}> Tengo autorización para usar las fotos</label>
        ${p.imageRightsApproved === undefined && (p.image || p.imageGallery?.length) ? '<small class="image-rights-note">Foto existente visible; autorización sin confirmar.</small>' : ''}
        <details class="gallery-editor"><summary>Galería (${p.imageGallery?.length || 0})</summary>
          <textarea data-field="imageGallery" rows="3" aria-label="Galería, una imagen por línea">${escapeHtml((p.imageGallery || []).join('\n'))}</textarea>
          <small>Una ruta o URL HTTPS por línea. La autorización incluye toda la galería.</small>
        </details>
        <details class="credit-editor"><summary>Créditos de las fotos</summary>
          <label>Autor <input type="text" data-credit="author" maxlength="300" value="${escapeHtml(p.credit?.author || '')}"></label>
          <label>Licencia <input type="text" data-credit="license" maxlength="150" value="${escapeHtml(p.credit?.license || '')}"></label>
          <label>Fuente <input type="text" data-credit="productUrl" maxlength="2048" value="${escapeHtml(p.credit?.productUrl || '')}"></label>
          <label>Imagen original <input type="text" data-credit="imageUrl" maxlength="2048" value="${escapeHtml(p.credit?.imageUrl || '')}"></label>
          <label>Enlace a licencia <input type="text" data-credit="licenseUrl" maxlength="2048" value="${escapeHtml(p.credit?.licenseUrl || '')}"></label>
          <label>Modificaciones y créditos adicionales <input type="text" data-credit="changes" maxlength="1000" value="${escapeHtml(p.credit?.changes || '')}"></label>
          <label class="image-rights"><input type="checkbox" data-credit="illustrative" ${p.credit?.illustrative ? 'checked' : ''}> Foto ilustrativa</label>
        </details>
      </td>
      <td class="col-id"><code title="El ID se conserva para no romper pedidos ni enlaces">${id}</code></td>
      <td class="col-del"><button type="button" class="del" data-delete aria-label="Eliminar ${escapeHtml(p.name)}" title="Eliminar">✕</button></td>
    </tr>`;
}

function renderTable() {
  const list = visibleProducts();
  els.rows.innerHTML = list.map(rowHtml).join('');
  $$('tr[data-id]', els.rows).forEach((row) => {
    const product = state.products.find((entry) => entry.id === row.dataset.id);
    if ((product?.image || product?.imageGallery?.length) && product.imageRightsApproved === undefined) {
      $('[data-field="imageRightsApproved"]', row).indeterminate = true;
    }
  });
  els.tableEmpty.hidden = list.length > 0;
  els.filterCount.textContent = `${list.length} de ${state.products.length}`;
}

/** Actualiza estado y mensajes de la fila sin reemplazarla (conserva el foco al tabular). */
function refreshRow(id) {
  const tr = els.rows.querySelector(`tr[data-id="${CSS.escape(id)}"]`);
  const p = state.products.find((x) => x.id === id);
  if (!tr || !p) return;
  const problems = state.problems.get(p.id);
  const messages = problems ? [...problems.errors, ...problems.warnings] : [];
  tr.classList.toggle('has-error', Boolean(problems?.errors.length));
  tr.classList.toggle('has-warning', Boolean(!problems?.errors.length && problems?.warnings.length));
  tr.classList.toggle('is-inactive', p.active === false);
  const cell = $('.col-name', tr);
  let msg = $('.row-msg', cell);
  if (messages.length) {
    if (!msg) { msg = document.createElement('p'); msg.className = 'row-msg'; cell.append(msg); }
    msg.textContent = messages.join(' · ');
  } else msg?.remove();
  const details = $('.source-details', cell);
  if (details) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = sourceDetails(p.source);
    const updated = wrapper.firstElementChild;
    updated.open = details.open;
    details.replaceWith(updated);
  }
  $('[data-field="name"]', tr).value = p.name;
  $('[data-field="brand"]', tr).value = p.brand || '';
  $('[data-field="category"]', tr).value = p.category;
  $('[data-field="price"]', tr).value = state.prices.get(p.id) || '';
  $('[data-field="image"]', tr).value = p.image || '';
  $('[data-field="active"]', tr).checked = p.active !== false;
  const rights = $('[data-field="imageRightsApproved"]', tr);
  rights.checked = p.imageRightsApproved === true;
  rights.disabled = !(p.image || p.imageGallery?.length);
  rights.indeterminate = !rights.disabled && p.imageRightsApproved === undefined;
  $('[data-field="imageGallery"]', tr).value = (p.imageGallery || []).join('\n');
  $('.gallery-editor summary', tr).textContent = `Galería (${p.imageGallery?.length || 0})`;
  $$('[data-credit]', tr).forEach((input) => {
    const value = p.credit?.[input.dataset.credit];
    if (input.type === 'checkbox') input.checked = value === true;
    else input.value = value || '';
  });
}

function renderUploadControl() {
  const input = $('[data-upload-new]');
  input.disabled = !uploadAvailable();
  input.closest('.file-btn').title = uploadAvailable() ? UPLOAD_HINT : UPLOAD_UNAVAILABLE;
}

function refreshAll() {
  recomputeProblems();
  renderBanner();
  renderSummary();
  renderCategoryOptions();
  renderTable();
  renderUploadControl();
}

let toastTimer;
function toast(message, ms = 3200) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, ms);
}

/* ---------- Edición en la tabla ---------- */

function updateField(id, field, input) {
  const p = state.products.find((x) => x.id === id);
  if (!p) return;
  const value = input.type === 'checkbox' ? input.checked : input.value;

  if (field === 'active') {
    p.active = value;
  } else if (field === 'imageRightsApproved') {
    p.imageRightsApproved = value;
  }
  else if (field === 'name') {
    const name = value.replace(/\s+/g, ' ').trim();
    if (!name) { toast('El nombre no puede quedar vacío.'); input.value = p.name; return; }
    p.name = name;
  } else if (field === 'brand') {
    p.brand = value.trim();
  } else if (field === 'category') {
    const category = productCategory(p.name, value);
    if (!category) { toast('La categoría no puede quedar vacía.'); input.value = p.category; return; }
    p.category = category;
  } else if (field === 'price') {
    state.prices.set(id, value);
    try {
      p.price = parsePriceInput(value);
      if (p.price === null && p.active !== false) toast('Sin precio: se mostrará "Precio a consultar".');
    } catch (error) {
      toast(error.message, 6000);
    }
  } else if (field === 'image') {
    const image = value.trim();
    if (image && !isSafeImagePath(image)) { toast('Ruta de imagen inválida. Usá assets/products/ o una URL HTTPS.'); input.value = p.image || ''; return; }
    if (image !== (p.image || '')) {
      p.credit = null;
      if (image || p.imageGallery?.length) p.imageRightsApproved = false;
      else delete p.imageRightsApproved;
      if (p.source) p.source.verificacion_imagen = 'cambiada_sin_verificar';
      toast('Imagen cambiada: confirmá nuevamente la autorización.');
    }
    p.image = image || null;
  } else if (field === 'imageGallery') {
    const images = value.split(/\r?\n/).map((image) => image.trim()).filter(Boolean);
    if (images.length > 50 || images.some((image) => !isSafeImagePath(image))) {
      toast('La galería contiene una ruta de imagen inválida.');
      input.value = (p.imageGallery || []).join('\n');
      return;
    }
    if (JSON.stringify(images) !== JSON.stringify(p.imageGallery || [])) {
      if (p.image || images.length) p.imageRightsApproved = false;
      else delete p.imageRightsApproved;
      if (p.source) p.source.verificacion_galeria = 'cambiada_sin_verificar';
      toast('Galería cambiada: confirmá nuevamente la autorización de todas las fotos.');
    }
    if (images.length) p.imageGallery = images; else delete p.imageGallery;
  }

  commit();
  if (field === 'category' || field === 'name') renderCategoryOptions();
  refreshRow(id);
}

function updateCredit(id, field, input) {
  const product = state.products.find((entry) => entry.id === id);
  if (!product) return;
  const credit = {
    author: '', productUrl: '', imageUrl: '', license: '', licenseUrl: '', changes: '', illustrative: false,
    ...(product.credit || {}),
    [field]: input.type === 'checkbox' ? input.checked : input.value.trim(),
  };
  try {
    if (!(product.image || product.imageGallery?.length) && Object.values(credit).some(Boolean)) {
      throw new Error('Agregá una imagen antes de cargar sus créditos.');
    }
    const next = Object.values(credit).some(Boolean) ? credit : null;
    buildCatalog([{ ...product, credit: next }], state.template);
    product.credit = next;
    commit();
    refreshRow(id);
  } catch (error) {
    toast(error.message, 6000);
    if (input.type === 'checkbox') input.checked = product.credit?.[field] === true;
    else input.value = product.credit?.[field] || '';
    input.focus();
  }
}

function deleteProduct(id) {
  const p = state.products.find((x) => x.id === id);
  if (!p) return;
  const ok = window.confirm(`¿Eliminar "${p.name}" del catálogo?\n\nSi solo no está disponible por ahora, conviene desactivarlo (desmarcar "Activo").`);
  if (!ok) return;
  state.products = state.products.filter((x) => x.id !== id);
  state.prices.delete(id);
  commit();
  renderCategoryOptions();
  renderTable();
  toast(`Se eliminó "${p.name}".`);
}

/* ---------- Alta manual ---------- */

function toggleAddForm(show = els.addForm.hidden) {
  els.addForm.hidden = !show;
  els.addError.hidden = true;
  if (show) els.addForm.elements.name.focus();
}

function addProduct(form) {
  const data = new FormData(form);
  const name = String(data.get('name') || '').replace(/\s+/g, ' ').trim();
  const brand = String(data.get('brand') || '').trim();
  const category = productCategory(name, data.get('category'));
  let price = null;
  const image = String(data.get('image') || '').trim();
  const active = data.get('active') === 'on';
  const errors = [];
  if (!name) errors.push('Ingresá el nombre.');
  if (!category) errors.push('Ingresá la categoría.');
  try { price = parsePriceInput(data.get('price')); } catch (error) { errors.push(error.message); }
  if (image && !isSafeImagePath(image)) errors.push('La ruta de imagen no es válida.');
  if (name && category && state.products.some((p) => productKey(p.name, p.category, p.brand) === productKey(name, category, brand))) {
    errors.push('Ya existe un producto con ese nombre, marca y categoría.');
  }
  if (errors.length) {
    els.addError.textContent = errors.join(' ');
    els.addError.hidden = false;
    return;
  }
  const product = {
    id: generateId(name, new Set(state.products.map((p) => p.id))),
    name, brand, category, price, active, image: image || null, credit: null,
  };
  if (image) product.imageRightsApproved = false;
  state.products.unshift(product);
  state.prices.set(product.id, price === null ? '' : String(price).replace('.', ','));
  commit();
  renderCategoryOptions();
  form.reset();
  els.addForm.elements.active.checked = true;
  els.search.value = '';
  state.filters.query = '';
  renderTable();
  toast(`Se agregó "${name}".`);
  form.elements.name.focus();
}

/* ---------- Subida de imágenes ---------- */

async function uploadProductImage(file, label) {
  const blob = await imageFileToWebp(file);
  let password = '';
  if (state.mode === 'github') {
    password = await askPassword('Ingresá la contraseña para subir la imagen al sitio.');
    if (!password) return null;
  }
  const url = `${UPLOAD_URL}?name=${encodeURIComponent(uploadSlug(label))}`;
  for (;;) {
    const res = await fetch(url, {
      method: 'PUT',
      cache: 'no-store',
      headers: {
        'Content-Type': 'image/webp',
        ...(password ? { Authorization: passwordAuthorization(password) } : {}),
      },
      body: blob,
    });
    const isJson = /^application\/(?:[\w.+-]*\+)?json\b/i.test(res.headers.get('content-type') || '');
    const data = isJson ? await res.json() : {};
    if (res.status === 401) {
      password = await askPassword('Contraseña incorrecta. Probá de nuevo.');
      if (!password) return null;
      continue;
    }
    if (res.status === 404 || res.status === 405) throw new Error(UPLOAD_UNAVAILABLE);
    if (!res.ok) throw new Error(data.error || `No se pudo subir la imagen (error ${res.status}).`);
    if (typeof data.path !== 'string' || !data.path.startsWith('assets/products/') || !isSafeImagePath(data.path)) {
      throw new Error('El servidor devolvió una ruta de imagen inesperada.');
    }
    return data.path;
  }
}

async function chooseAndUpload(input, productName, apply) {
  const file = input.files[0];
  input.value = '';
  if (!file || state.saving) return;
  const button = input.closest('.file-btn');
  input.disabled = true;
  button.setAttribute('aria-busy', 'true');
  toast('Convirtiendo y subiendo la imagen…', 30000);
  try {
    const path = await uploadProductImage(file, productName);
    if (path) apply(path);
    else toast('Subida cancelada.');
  } catch (error) {
    console.error('No se pudo subir la imagen.', error);
    toast(error.message || 'No se pudo subir la imagen.', 8000);
  } finally {
    input.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

function uploadForProduct(input) {
  const id = input.closest('tr[data-id]').dataset.id;
  const product = state.products.find((entry) => entry.id === id);
  if (!product) return;
  return chooseAndUpload(input, product.name, (path) => {
    // La fila pudo redibujarse durante la subida; se aplica al producto por su ID.
    const field = document.createElement('input');
    field.value = path;
    updateField(id, 'image', field);
    toast(`Imagen subida (${path}). Confirmá la autorización y presioná Guardar.`, 8000);
  });
}

function uploadForNewProduct(input) {
  return chooseAndUpload(input, els.addForm.elements.name.value, (path) => {
    els.addForm.elements.image.value = path;
    toast(`Imagen subida (${path}).`, 5000);
  });
}

/* ---------- Importación CSV y JSON ---------- */

async function handleImportFile(file, type) {
  if (!file) return;
  if (!file.size || file.size > 4 * 1024 * 1024) throw new Error('El archivo debe tener contenido y pesar como máximo 4 MB.');
  const base = prepareCatalog();
  const buffer = await file.arrayBuffer();
  const text = type === 'csv' ? decodeCsv(buffer) : new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, '');
  const content = type === 'csv' ? text : JSON.parse(text);
  state.pendingImport = { type, content, base, result: null, fileName: file.name };
  $('[data-import-mode]').value = 'merge';
  $('[data-import-mode-label]').hidden = type !== 'json';
  renderImportPreview();
  els.importDialog.showModal();
}

function renderImportPreview() {
  const pending = state.pendingImport;
  try {
    pending.result = pending.type === 'csv'
      ? prepareCsvImport(pending.base, pending.content)
      : prepareJsonImport(pending.base, pending.content, $('[data-import-mode]').value);
    const { added, updated, unchanged, removed = 0, errors = [], warnings = [], changes = [], missing = [] } = pending.result;
    els.importFile.textContent = `${pending.fileName} · ${added + updated + unchanged} filas válidas`;
    const changeRows = changes.slice(0, 100).map((change) => `<tr><td>${escapeHtml(change.name)}</td><td>${escapeHtml(change.kind)}</td><td>${escapeHtml(change.fields.join(' · ') || '—')}</td></tr>`).join('');
    const missingRows = missing.map((product) => `<tr><td><input type="checkbox" data-missing="${escapeHtml(product.id)}" aria-label="Desactivar ${escapeHtml(product.name)}"></td><td>${escapeHtml(product.name)}</td><td>${escapeHtml(product.category)}</td></tr>`).join('');
    els.importBody.innerHTML = `<div class="imp-stats">
      <div><span>Nuevos</span><strong>${added}</strong></div><div><span>Actualizados</span><strong>${updated}</strong></div>
      <div><span>Sin cambios</span><strong>${unchanged}</strong></div><div class="${errors.length ? 'err' : ''}"><span>Con errores</span><strong>${errors.length}</strong></div>
      ${removed ? `<div class="warn"><span>Eliminados</span><strong>${removed}</strong></div>` : ''}
    </div>
    ${errors.length ? `<p class="err">Corregí los errores antes de aplicar la importación.</p><ul class="problem-list">${errors.slice(0, 20).map((error) => `<li class="err">${escapeHtml(error)}</li>`).join('')}</ul>` : ''}
    ${warnings.length ? `<p class="warn">${warnings.slice(0, 5).map(escapeHtml).join(' · ')}</p>` : ''}
    ${changes.length ? `<details class="imp-section" open><summary><span>Productos nuevos y actualizados</span><strong>${changes.length}</strong></summary><div class="imp-scroll"><table class="imp-table"><thead><tr><th>Producto</th><th>Estado</th><th>Cambios</th></tr></thead><tbody>${changeRows}</tbody></table></div>${changes.length > 100 ? '<p class="imp-note">Se muestran los primeros 100 cambios.</p>' : ''}</details>` : ''}
    ${missing.length ? `<details class="imp-section warn"><summary><span>Productos activos no incluidos en el CSV</span><strong>${missing.length}</strong></summary><p class="imp-note">No se eliminan. Marcá solo los que quieras desactivar.</p><label class="check select-all"><input type="checkbox" data-missing-all> Seleccionar todos</label><div class="imp-scroll"><table class="imp-table"><thead><tr><th>Desactivar</th><th>Producto</th><th>Categoría</th></tr></thead><tbody>${missingRows}</tbody></table></div></details>` : ''}
    <p class="imp-note">${pending.type === 'csv' || $('[data-import-mode]').value === 'merge' ? 'Los productos ausentes no se eliminan.' : 'Reemplazar modifica todo el catálogo del borrador.'}</p>`;
    $('[data-apply-import]').disabled = errors.length > 0;
  } catch (error) {
    pending.result = null;
    els.importBody.innerHTML = `<p class="err">${escapeHtml(error.message)}</p>`;
    $('[data-apply-import]').disabled = true;
  }
}

function applyPendingImport() {
  const pending = state.pendingImport;
  if (!pending?.result || pending.result.errors?.length) return;
  if (pending.type === 'json' && $('[data-import-mode]').value === 'replace' &&
      !window.confirm(`¿Reemplazar el catálogo del borrador? Se quitarán ${pending.result.removed} productos que no están en el archivo.`)) return;
  const deactivate = new Set($$('[data-missing]:checked', els.importBody).map((input) => input.dataset.missing));
  state.template = pending.result.catalog;
  state.products = pending.result.catalog.products.map((product) =>
    deactivate.has(product.id) ? { ...product, active: false } : { ...product });
  resetPrices();
  els.importDialog.close();
  commit();
  refreshAll();
  toast(`Importación aplicada: ${pending.result.added} nuevos, ${pending.result.updated} actualizados${deactivate.size ? `, ${deactivate.size} desactivados` : ''}.`, 5000);
}

/* ---------- Exportación ---------- */

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportJson() {
  const report = validateAdminCatalog(state.products, state.template, state.prices);
  if (!report.valid) {
    renderSummary();
    els.validation.scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast(`No se puede exportar: hay ${report.errors.length} error(es). Revisalos en el resumen.`, 5000);
    return;
  }
  const catalog = prepareCatalog();
  const json = JSON.stringify(catalog, null, 2) + '\n';
  download('catalog.json', json, 'application/json');
  toast(`catalog.json exportado (${catalog.products.length} productos). Reemplazá data/catalog.json para publicarlo.`, 6000);
}

function exportCsv() {
  const sep = els.csvSeparator.value;
  const products = prepareCatalog().products;
  download(`catalogo-favela-almacen-${new Date().toISOString().slice(0, 10)}.csv`, exportProductsCsv(products, sep), 'text/csv;charset=utf-8');
}

/* ---------- Guardar y publicar ---------- */

function askPassword(message) {
  const dialog = $('[data-password-dialog]');
  const input = $('[data-password-input]', dialog);
  $('[data-password-message]', dialog).textContent = message;
  input.value = '';
  dialog.returnValue = '';
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'ok' && input.value ? input.value : null);
      input.value = '';
    }, { once: true });
    dialog.showModal();
    input.focus();
  });
}

async function putCatalog(catalog, force, revision, password) {
  const res = await fetch(SAVE_URL, {
    method: 'PUT',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'If-Match': revision,
      ...(password ? { Authorization: passwordAuthorization(password) } : {}),
    },
    body: JSON.stringify({ baseUpdatedAt: state.template.updatedAt, force, catalog }),
  });
  const contentType = res.headers.get('content-type') || '';
  if (!/^application\/(?:[\w.+-]*\+)?json\b/i.test(contentType)) {
    throw new Error('El servidor no devolvió una respuesta válida. El borrador se conserva.');
  }
  const data = await res.json();
  return { status: res.status, ok: res.ok, data, revision: catalogRevision(res, state.mode) };
}

async function saveCatalog() {
  if (state.saving) return;
  if (!state.draftSavedAt) { toast('No hay cambios sin guardar.'); return; }
  if (state.mode === 'export') {
    toast('La API no permite guardar. Exportá catalog.json para aplicar los cambios.', 8000);
    return;
  }
  const report = validateAdminCatalog(state.products, state.template, state.prices);
  if (!report.valid) {
    renderSummary();
    els.validation.scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast(`No se puede guardar: hay ${report.errors.length} error(es). Revisalos en el resumen.`, 5000);
    return;
  }
  const catalog = prepareCatalog();
  const button = $('[data-save]');
  state.saving = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = 'Guardando…';
  const controls = $$('input, textarea, select, button', $('main.wrap')).filter((control) => control !== button);
  const disabled = new Map(controls.map((control) => [control, control.disabled]));
  controls.forEach((control) => { control.disabled = true; });
  try {
    let force = false;
    let revision = state.draftBase;
    if (state.conflict || !revision) {
      if (!window.confirm('El catálogo publicado cambió desde que empezaste a editar. ¿Reemplazarlo con tus cambios?')) {
        toast('Guardado cancelado. El borrador se conserva.', 6000);
        return;
      }
      const current = await loadAdminCatalog();
      if (current.mode !== state.mode || !current.revision) throw new Error('No se pudo obtener la versión actual. El borrador se conserva.');
      revision = current.revision;
      force = true;
    }
    let password = '';
    if (state.mode === 'github') {
      password = await askPassword('Ingresá la contraseña para guardar y publicar el catálogo.');
      if (!password) { toast('Guardado cancelado. Los cambios siguen en el borrador.'); return; }
    }
    for (;;) {
      const { status, ok, data, revision: savedRevision } = await putCatalog(catalog, force, revision, password);
      if (ok) {
        if (!savedRevision) throw new Error('El servidor no informó la nueva versión. Recargá y revisá antes de reintentar.');
        onSaved(data, savedRevision);
        return;
      }
      if (status === 401) {
        password = await askPassword('Contraseña incorrecta. Probá de nuevo.');
        if (!password) { toast('Guardado cancelado. Los cambios siguen en el borrador.'); return; }
        continue;
      }
      if (status === 409 && !force) {
        state.conflict = true;
        if (!window.confirm('El catálogo publicado cambió desde que empezaste a editar (por ejemplo, desde otra computadora). ¿Reemplazarlo con tus cambios?')) {
          renderBanner();
          toast('Guardado cancelado. El borrador se conserva.', 6000);
          return;
        }
        const current = await loadAdminCatalog();
        if (current.mode !== state.mode || !current.revision) throw new Error('No se pudo obtener la versión actual. El borrador se conserva.');
        revision = current.revision;
        force = true;
        continue;
      }
      if (status === 404 || status === 405 || status === 501) {
        toast('Este servidor no permite guardar. En tu PC usá "npm run serve"; mientras tanto podés usar Exportar catalog.json.', 8000);
        return;
      }
      const detail = data.errors?.length ? ` ${data.errors.slice(0, 3).join(' · ')}` : '';
      if (status === 409) state.conflict = true;
      toast(`No se pudo guardar: ${data.error || `error ${status}`}${detail}`, 8000);
      return;
    }
  } catch (error) {
    console.error('No se pudo guardar el catálogo.', error);
    toast(error.message || 'No se pudo conectar para guardar. Los cambios siguen en el borrador.', 8000);
  } finally {
    state.saving = false;
    for (const [control, wasDisabled] of disabled) control.disabled = wasDisabled;
    button.removeAttribute('aria-busy');
    button.textContent = 'Guardar';
    renderBanner();
  }
}

function onSaved(result, revision) {
  const saved = buildCatalog(catalogProducts(result.catalog), result.catalog);
  const updatedAt = saved.updatedAt;
  state.published = clone(saved);
  state.template = clone(saved);
  state.products = catalogProducts(saved);
  state.revision = revision;
  state.draftBase = revision;
  state.conflict = false;
  state.draftSavedAt = null;
  state.draftPersisted = false;
  removeDraft();
  resetPrices();
  if (result.mode === 'github') {
    state.publishing = { updatedAt, savedAt: new Date().toISOString() };
    try {
      localStorage.setItem(PENDING_KEY, JSON.stringify(state.publishing));
    } catch (error) {
      console.warn('No se pudo guardar el aviso de publicación.', error);
      toast('No se pudo guardar el aviso de publicación en este navegador.', 6000);
    }
    watchPublish();
    toast(`Guardado en GitHub (${saved.products.length} productos). La publicación está pendiente de confirmación.`, 6000);
  } else {
    clearPublishing();
    toast(`Guardado: data/catalog.json actualizado (${saved.products.length} productos).`, 5000);
  }
  refreshAll();
}

function clearPublishing() {
  state.publishing = null;
  try { localStorage.removeItem(PENDING_KEY); } catch (error) { console.warn('No se pudo quitar el aviso de publicación.', error); }
}

function loadPublishing() {
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
    return pending?.updatedAt && Number.isFinite(Date.parse(pending.savedAt)) ? pending : null;
  } catch (error) {
    console.warn('No se pudo recuperar el aviso de publicación.', error);
    return null;
  }
}

let publishTimer = null;
function watchPublish() {
  clearTimeout(publishTimer);
  if (!state.publishing) return;
  publishTimer = setTimeout(async () => {
    try {
      const res = await fetch(PUBLISHED_URL, { cache: 'no-store' });
      const data = res.ok ? await res.json() : null;
      if (data?.updatedAt && state.publishing && data.updatedAt === state.publishing.updatedAt) {
        clearPublishing();
        renderBanner();
        toast('El catálogo ya está publicado en el sitio.');
        return;
      }
    } catch (error) { console.warn('Todavía no se pudo comprobar la publicación.', error); }
    if (state.publishing && Date.now() - Date.parse(state.publishing.savedAt) > PUBLISH_TIMEOUT_MS) {
      toast('El sitio todavía no muestra lo guardado. Revisá el deploy en Cloudflare Pages.', 8000);
      return;
    }
    watchPublish();
  }, 20000);
}

/* ---------- Eventos ---------- */

function bindEvents() {
  els.rows.addEventListener('input', (e) => {
    if (!e.target.matches('[data-field="price"]')) return;
    const id = e.target.closest('tr[data-id]')?.dataset.id;
    if (!state.prices.has(id)) return;
    state.prices.set(id, e.target.value);
    commit();
  });
  els.rows.addEventListener('change', (e) => {
    const field = e.target.dataset.field;
    const credit = e.target.dataset.credit;
    const tr = e.target.closest('tr[data-id]');
    if (field && tr) updateField(tr.dataset.id, field, e.target);
    else if (credit && tr) updateCredit(tr.dataset.id, credit, e.target);
    else if (tr && e.target.matches('[data-upload]')) uploadForProduct(e.target);
  });
  els.rows.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input[type="text"]')) e.target.blur();
  });
  els.rows.addEventListener('click', (e) => {
    const del = e.target.closest('[data-delete]');
    if (del) deleteProduct(del.closest('tr').dataset.id);
  });

  els.search.addEventListener('input', () => { state.filters.query = els.search.value; renderTable(); });
  els.filterCategory.addEventListener('change', () => { state.filters.category = els.filterCategory.value; renderTable(); });
  els.filterStatus.addEventListener('change', () => { state.filters.status = els.filterStatus.value; renderTable(); });

  $$('[data-toggle-add]').forEach((b) => b.addEventListener('click', () => toggleAddForm()));
  els.addForm.addEventListener('submit', (e) => { e.preventDefault(); addProduct(els.addForm); });
  $('[data-upload-new]').addEventListener('change', (e) => uploadForNewProduct(e.target));

  for (const [input, type] of [[els.csvInput, 'csv'], [els.jsonInput, 'json']]) {
    input.addEventListener('change', async () => {
      try { await handleImportFile(input.files[0], type); }
      catch (error) { console.error(error); toast(error.message || `No se pudo leer el archivo ${type.toUpperCase()}.`, 6000); }
      finally { input.value = ''; }
    });
  }

  els.importBody.addEventListener('change', (e) => {
    if (e.target.matches('[data-missing-all]')) {
      $$('[data-missing]', els.importBody).forEach((c) => { c.checked = e.target.checked; });
    }
  });
  $('[data-apply-import]').addEventListener('click', applyPendingImport);
  $('[data-import-mode]').addEventListener('change', renderImportPreview);
  els.importDialog.addEventListener('close', () => { state.pendingImport = null; });

  $('[data-save]').addEventListener('click', saveCatalog);
  $('[data-export-json]').addEventListener('click', () => {
    try { exportJson(); } catch (error) { console.error(error); toast(error.message, 6000); }
  });
  $('[data-export-csv]').addEventListener('click', () => {
    try { exportCsv(); } catch (error) { console.error(error); toast(error.message, 6000); }
  });
  $('[data-discard]').addEventListener('click', () => {
    if (!state.draftSavedAt) { toast('No hay cambios locales para descartar.'); return; }
    if (window.confirm('¿Descartar todos los cambios locales y volver al catálogo publicado?')) discardDraft();
  });

  window.addEventListener('beforeunload', (e) => {
    if (state.pendingImport || state.saving || (state.draftSavedAt && !state.draftPersisted)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

/* ---------- Inicio ---------- */

async function init() {
  bindEvents();
  try {
    const current = await loadAdminCatalog();
    state.published = clone(current.catalog);
    state.template = clone(current.catalog);
    state.products = catalogProducts(current.catalog);
    state.revision = current.revision;
    state.draftBase = current.revision;
    state.mode = current.mode;
    resetPrices();
    els.warning.textContent = current.warning;
    els.warning.hidden = !current.warning;
  } catch (error) {
    console.error('No se pudo cargar el catálogo publicado.', error);
    els.warning.textContent = error.message || 'No se pudo cargar el catálogo.';
    els.warning.hidden = false;
    $$('input, button, select', $('main.wrap')).forEach((input) => { input.disabled = true; });
    return;
  }

  // El aviso se mantiene hasta comprobar la versión en el sitio público.
  const pending = loadPublishing();
  if (pending) {
    state.publishing = { updatedAt: pending.updatedAt, savedAt: pending.savedAt };
    watchPublish();
  }

  const draft = loadDraft();
  if (draft) {
    state.template = clone(draft.catalog);
    state.products = catalogProducts(draft.catalog);
    state.prices = draft.prices;
    state.draftSavedAt = draft.savedAt;
    state.draftBase = draft.baseRevision;
    state.draftToken = draft.token;
    state.draftPersisted = true;
    state.conflict = state.mode !== 'export' && state.draftBase !== state.revision;
  }
  refreshAll();
}

init();
