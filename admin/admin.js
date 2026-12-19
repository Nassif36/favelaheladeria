import { parsePriceInput, slugify } from '../js/lib/format.js';
import { passwordAuthorization } from '../js/lib/admin-api.js';
import { validateHelados } from '../js/lib/helados.js';

const DRAFT_KEY = 'favela-heladeria.admin.helados.v1';
const SAVE_URL = '../api/helados';
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const clone = (value) => JSON.parse(JSON.stringify(value));
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);

const els = {
  banner: $('[data-banner]'),
  error: $('[data-error]'),
  flavors: $('[data-flavors]'),
  portions: $('[data-portions]'),
  extras: $('[data-extras]'),
  flavorSummary: $('[data-flavor-summary]'),
  addDialog: $('[data-add-dialog]'),
  addForm: $('[data-add-form]'),
  dialogTitle: $('[data-dialog-title]'),
  categoryField: $('[data-category-field]'),
  category: $('[data-add-form] select[name="category"]'),
  extraFields: $('[data-extra-fields]'),
  formError: $('[data-form-error]'),
  passwordDialog: $('[data-password-dialog]'),
  passwordInput: $('[data-password-input]'),
  toast: $('[data-toast]'),
  save: $('[data-save]'),
};

const state = {
  catalog: null,
  published: null,
  revision: null,
  mode: 'export',
  saving: false,
  dirty: false,
  addType: 'flavor',
};

let toastTimer;
function toast(message, duration = 3500) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, duration);
}

function showError(message) {
  els.error.textContent = message;
  els.error.hidden = !message;
}

function saveDraft() {
  if (!state.catalog) return;
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      catalog: state.catalog,
      revision: state.revision,
      savedAt: new Date().toISOString()
    }));
  } catch (error) {
    console.warn('No se pudo guardar el borrador.', error);
    toast('No se pudo guardar el borrador en este navegador.', 7000);
  }
}

function markDirty() {
  state.dirty = true;
  saveDraft();
  renderBanner();
}

function renderBanner() {
  const source = state.mode === 'local' ? 'servidor local'
    : state.mode === 'github' ? 'sitio publicado' : 'modo exportación';
  els.banner.innerHTML = state.dirty
    ? `<strong>Cambios sin publicar.</strong> El borrador está guardado en este navegador.`
    : `Editando helados, precios y disponibilidad desde el ${escapeHtml(source)}.`;
  els.banner.hidden = false;
}

function disabled(name) {
  return new Set(state.catalog.disabledFlavors || []).has(name);
}

function setFlavorDisabled(name, isDisabled) {
  const values = new Set(state.catalog.disabledFlavors || []);
  if (isDisabled) values.add(name);
  else values.delete(name);
  state.catalog.disabledFlavors = [...values];
}

function flavorRows() {
  els.flavors.innerHTML = state.catalog.flavors.map((group, groupIndex) => `
    <section class="flavor-group">
      <h3>${escapeHtml(group.category)}</h3>
      <div class="flavor-list">
        ${group.names.map((name, nameIndex) => `
          <div class="flavor-row ${disabled(name) ? 'disabled-row' : ''}" data-group="${groupIndex}" data-flavor-index="${nameIndex}">
            <input type="checkbox" data-flavor-active ${disabled(name) ? '' : 'checked'} aria-label="Habilitar ${escapeHtml(name)}">
            <input type="text" data-flavor-name value="${escapeHtml(name)}" maxlength="120" aria-label="Nombre del sabor">
            <button class="delete" type="button" data-delete-flavor aria-label="Eliminar ${escapeHtml(name)}" title="Eliminar">×</button>
          </div>`).join('')}
      </div>
    </section>`).join('');
  const active = state.catalog.flavors.reduce((total, group) =>
    total + group.names.filter((name) => !disabled(name)).length, 0);
  const total = state.catalog.flavors.reduce((sum, group) => sum + group.names.length, 0);
  els.flavorSummary.textContent = `${active} habilitados de ${total}`;
}

function itemCard(entry, type) {
  const isPortion = type === 'portion';
  return `
    <article class="item-card ${entry.active === false ? 'disabled-row' : ''}" data-type="${type}" data-id="${escapeHtml(entry.id)}">
      <div class="item-fields">
        <label class="field field-wide">Nombre
          <input type="text" data-item-field="name" value="${escapeHtml(entry.name)}" maxlength="200">
        </label>
        ${isPortion ? `<label class="field">Etiqueta
          <input type="text" data-item-field="label" value="${escapeHtml(entry.label)}" maxlength="40">
        </label>` : ''}
        <label class="field">Precio (ARS)
          <input type="text" inputmode="decimal" data-item-field="price" value="${String(entry.price).replace('.', ',')}">
        </label>
        ${isPortion ? `<label class="field">Máximo de gustos
          <input type="number" min="1" max="20" data-item-field="maxFlavors" value="${entry.maxFlavors}">
        </label>` : ''}
      </div>
      <div class="item-actions">
        <label class="active-label"><input type="checkbox" data-item-field="active" ${entry.active !== false ? 'checked' : ''}> Habilitado</label>
        ${isPortion ? '' : '<button class="delete" type="button" data-delete-extra aria-label="Eliminar extra" title="Eliminar">×</button>'}
      </div>
    </article>`;
}

function renderItems() {
  els.portions.innerHTML = state.catalog.portions.map((entry) => itemCard(entry, 'portion')).join('');
  els.extras.innerHTML = state.catalog.extras.map((entry) => itemCard(entry, 'extra')).join('');
}

function render() {
  flavorRows();
  renderItems();
  renderBanner();
}

function validateAndCommit(errorMessage = 'Revisá los datos antes de guardar.', previous = null) {
  try {
    state.catalog = validateHelados(state.catalog);
    showError('');
    markDirty();
    return true;
  } catch (error) {
    if (previous) state.catalog = previous;
    showError(`${errorMessage} ${error.message}`);
    return false;
  }
}

function updateFlavor(row, field, input) {
  const previous = clone(state.catalog);
  const group = state.catalog.flavors[Number(row.dataset.group)];
  const index = Number(row.dataset.flavorIndex);
  const oldName = group?.names[index];
  if (!oldName) return;
  if (field === 'active') {
    setFlavorDisabled(oldName, !input.checked);
  } else if (field === 'name') {
    const name = input.value.replace(/\s+/g, ' ').trim();
    if (!name) {
      input.value = oldName;
      toast('El nombre del sabor no puede quedar vacío.');
      return;
    }
    const wasDisabled = disabled(oldName);
    group.names[index] = name;
    if (wasDisabled) {
      setFlavorDisabled(oldName, false);
      setFlavorDisabled(name, true);
    }
  }
  if (!validateAndCommit('Revisá el sabor.', previous)) {
    flavorRows();
    return;
  }
  flavorRows();
}

function updateItem(card, field, input) {
  const previous = clone(state.catalog);
  const collection = card.dataset.type === 'portion' ? 'portions' : 'extras';
  const entry = state.catalog[collection].find((item) => item.id === card.dataset.id);
  if (!entry) return;
  try {
    if (field === 'active') entry.active = input.checked;
    else if (field === 'price') entry.price = parsePriceInput(input.value);
    else if (field === 'maxFlavors') entry.maxFlavors = Number(input.value);
    else entry[field] = input.value.replace(/\s+/g, ' ').trim();
    if (!validateAndCommit('Revisá el artículo.', previous)) {
      renderItems();
      return;
    }
    renderItems();
  } catch (error) {
    state.catalog = previous;
    showError(error.message);
    renderItems();
  }
}

function deleteFlavor(button) {
  const row = button.closest('[data-flavor-index]');
  const group = state.catalog.flavors[Number(row.dataset.group)];
  const name = group?.names[Number(row.dataset.flavorIndex)];
  if (!name || !window.confirm(`¿Eliminar el sabor "${name}"?`)) return;
  group.names.splice(Number(row.dataset.flavorIndex), 1);
  setFlavorDisabled(name, false);
  state.catalog.flavors = state.catalog.flavors.filter((value) => value.names.length);
  validateAndCommit();
  flavorRows();
}

function openAddDialog(type) {
  state.addType = type;
  els.addForm.reset();
  els.formError.hidden = true;
  const isFlavor = type === 'flavor';
  els.dialogTitle.textContent = isFlavor ? 'Agregar sabor' : 'Agregar extra';
  els.categoryField.hidden = !isFlavor;
  els.category.required = isFlavor;
  els.extraFields.hidden = isFlavor;
  els.extraFields.querySelector('input').required = !isFlavor;
  els.category.innerHTML = state.catalog.flavors.map((group) =>
    `<option value="${escapeHtml(group.category)}">${escapeHtml(group.category)}</option>`).join('');
  els.addDialog.showModal();
  els.addForm.elements.name.focus();
}

function addEntry() {
  const previous = clone(state.catalog);
  const name = els.addForm.elements.name.value.replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('Ingresá un nombre.');
  if (state.addType === 'flavor') {
    const group = state.catalog.flavors.find((entry) => entry.category === els.category.value);
    if (!group) throw new Error('Elegí una categoría.');
    group.names.push(name);
  } else {
    const price = parsePriceInput(els.addForm.elements.price.value);
    if (!price) throw new Error('Ingresá un precio mayor que cero.');
    const used = new Set([...state.catalog.portions, ...state.catalog.extras].map((item) => item.id));
    let id = slugify(`extra-${name}`);
    let suffix = 2;
    while (used.has(id)) id = `${slugify(`extra-${name}`)}-${suffix++}`;
    state.catalog.extras.push({ id, name, price, active: true });
  }
  if (!validateAndCommit('No se pudo agregar.', previous)) {
    throw new Error(els.error.textContent);
  }
}

function askPassword() {
  els.passwordInput.value = '';
  els.passwordDialog.returnValue = '';
  return new Promise((resolve) => {
    els.passwordDialog.addEventListener('close', () => {
      const value = els.passwordDialog.returnValue === 'ok' ? els.passwordInput.value : '';
      els.passwordInput.value = '';
      resolve(value || null);
    }, { once: true });
    els.passwordDialog.showModal();
    els.passwordInput.focus();
  });
}

async function load() {
  let warning = '';
  try {
    const response = await fetch(SAVE_URL, { cache: 'no-store' });
    if (response.ok) {
      state.catalog = validateHelados(await response.json());
      state.revision = response.headers.get('etag');
      state.mode = response.headers.get('x-catalog-mode');
    } else {
      const body = await response.json().catch(() => ({}));
      warning = body.error || `La API respondió HTTP ${response.status}.`;
    }
  } catch (error) {
    warning = error.message;
  }
  if (!state.catalog) {
    const response = await fetch('../data/helados.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('No se pudieron cargar los sabores.');
    state.catalog = validateHelados(await response.json());
    state.revision = null;
    state.mode = 'export';
  }
  state.published = clone(state.catalog);
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY));
    if (draft?.catalog) {
      state.catalog = validateHelados(draft.catalog);
      state.revision = draft.revision || state.revision;
      state.dirty = true;
    }
  } catch (error) {
    console.warn('Se ignoró un borrador inválido.', error);
    localStorage.removeItem(DRAFT_KEY);
  }
  if (warning && state.mode === 'export') showError(`${warning} Podés editar y exportar el JSON.`);
  render();
}

async function save() {
  if (!state.dirty) return toast('No hay cambios para guardar.');
  if (state.mode === 'export' || !state.revision) {
    return toast('La API no está disponible. Usá Exportar JSON.', 6500);
  }
  let password = '';
  if (state.mode === 'github') {
    password = await askPassword();
    if (!password) return;
  }
  state.saving = true;
  els.save.disabled = true;
  els.save.textContent = 'Guardando…';
  try {
    const catalog = validateHelados(state.catalog);
    for (;;) {
      const response = await fetch(SAVE_URL, {
        method: 'PUT',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'If-Match': state.revision,
          ...(password ? { Authorization: passwordAuthorization(password) } : {})
        },
        body: JSON.stringify(catalog)
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 401 && state.mode === 'github') {
        password = await askPassword();
        if (!password) return;
        continue;
      }
      if (!response.ok) throw new Error(body.error || `No se pudo guardar (HTTP ${response.status}).`);
      state.catalog = validateHelados(body.catalog);
      state.published = clone(state.catalog);
      state.revision = response.headers.get('etag');
      state.dirty = false;
      localStorage.removeItem(DRAFT_KEY);
      showError('');
      render();
      toast('Cambios guardados y listos para publicarse.');
      return;
    }
  } catch (error) {
    showError(`${error.message} El borrador se conserva.`);
  } finally {
    state.saving = false;
    els.save.disabled = false;
    els.save.textContent = 'Guardar cambios';
  }
}

function bindEvents() {
  $('[data-add-flavor]').addEventListener('click', () => openAddDialog('flavor'));
  $('[data-add-extra]').addEventListener('click', () => openAddDialog('extra'));
  els.addForm.addEventListener('submit', (event) => {
    if (event.submitter?.value !== 'save') return;
    event.preventDefault();
    try {
      addEntry();
      els.addDialog.close();
      render();
      toast(state.addType === 'flavor' ? 'Sabor agregado.' : 'Extra agregado.');
    } catch (error) {
      els.formError.textContent = error.message;
      els.formError.hidden = false;
    }
  });
  els.flavors.addEventListener('change', (event) => {
    const row = event.target.closest('[data-flavor-index]');
    if (!row) return;
    updateFlavor(row, event.target.matches('[data-flavor-active]') ? 'active' : 'name', event.target);
  });
  els.flavors.addEventListener('click', (event) => {
    const button = event.target.closest('[data-delete-flavor]');
    if (button) deleteFlavor(button);
  });
  for (const container of [els.portions, els.extras]) {
    container.addEventListener('change', (event) => {
      const card = event.target.closest('[data-item-field]');
      if (card) updateItem(event.target.closest('[data-id]'), event.target.dataset.itemField, event.target);
    });
    container.addEventListener('click', (event) => {
      const button = event.target.closest('[data-delete-extra]');
      if (!button) return;
      const item = state.catalog.extras.find((entry) => entry.id === button.closest('[data-id]').dataset.id);
      if (item && window.confirm(`¿Eliminar "${item.name}"?`)) {
        state.catalog.extras = state.catalog.extras.filter((entry) => entry.id !== item.id);
        validateAndCommit();
        renderItems();
      }
    });
  }
  els.save.addEventListener('click', save);
  $('[data-export]').addEventListener('click', () => {
    try {
      const data = JSON.stringify(validateHelados(state.catalog), null, 2) + '\n';
      const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: 'helados.json' });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      showError(error.message);
    }
  });
  $('[data-discard]').addEventListener('click', () => {
    if (!state.dirty || !window.confirm('¿Descartar los cambios de este navegador?')) return;
    state.catalog = clone(state.published);
    state.dirty = false;
    localStorage.removeItem(DRAFT_KEY);
    showError('');
    render();
  });
}

bindEvents();
load().catch((error) => {
  console.error(error);
  showError(error.message);
});
