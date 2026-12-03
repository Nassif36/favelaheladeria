import { SETTINGS } from './config.js';
import { createCart, MAX_FLAVORS, MAX_QUANTITY } from './lib/cart.js';
import { escapeHtml, formatMoney, formatQuantity } from './lib/format.js';
import { buildOrderMessage, buildWhatsAppUrl } from './lib/whatsapp.js';
import { normalizePickupDetails } from './lib/pickup.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const FLAVOR_TEXTURE_CLASSES = {
  Cremas: 'flavor-texture-cremas',
  Chocolates: 'flavor-texture-chocolates',
  'Dulce de leche': 'flavor-texture-dulce-de-leche',
  'Al agua': 'flavor-texture-al-agua'
};

const els = {
  contactLinks: $$('[data-whatsapp-contact]'),
  contactWarning: $('[data-contact-warning]'),
  iceCreamFields: $('[data-ice-cream-fields]'),
  iceCreamForm: $('[data-ice-cream-form]'),
  iceCreamFlavors: $('[data-ice-cream-flavors]'),
  iceCreamPortions: $('[data-ice-cream-portions]'),
  iceCreamCount: $('[data-ice-cream-count]'),
  flavorGuidance: $('[data-flavor-guidance]'),
  flavorError: $('[data-flavor-error]'),
  iceCreamSubmit: $('[data-ice-cream-submit]'),
  iceCreamExtras: $('[data-ice-cream-extras]'),
  builder: $('.ice-cream-builder'),
  wizardPanels: $$('[data-wizard-panel]'),
  wizardProgress: $('[data-wizard-progress-text]'),
  wizardIndicators: $$('[data-wizard-indicator]'),
  wizardPortion: $('[data-wizard-portion]'),
  wizardSummaryPortion: $('[data-wizard-summary-portion]'),
  wizardSummaryFlavors: $('[data-wizard-summary-flavors]'),
  wizardSummaryPrice: $('[data-wizard-summary-price]'),
  wizardNextPortion: $('[data-wizard-next="1"]'),
  wizardNextFlavors: $('[data-wizard-next="2"]'),
  wizardSubmit: $('[data-wizard-submit]'),
  priceCards: $('[data-price-cards]'),
  pickupDialog: $('[data-pickup-dialog]'),
  pickupForm: $('[data-pickup-form]'),
  pickupError: $('[data-pickup-error]'),
  pickupSummary: $('[data-pickup-summary]'),
  useLocation: $('[data-use-location]'),
  locationStatus: $('[data-location-status]'),
  locationLink: $('[data-location-link]'),
  dialog: $('[data-cart-dialog]'),
  cartList: $('[data-cart-list]'),
  cartEmpty: $('[data-cart-empty]'),
  cartCount: $('[data-cart-count]'),
  cartEstimate: $('[data-cart-estimate]'),
  estimateLabel: $('[data-estimate-label]'),
  estimateValue: $('[data-estimate-value]'),
  sendOrder: $('[data-send-order]'),
  copyOrder: $('[data-copy-order]'),
  clearCart: $('[data-clear-cart]'),
  toast: $('[data-toast]'),
  manualCopy: $('[data-manual-copy]'),
  copyText: $('[data-copy-text]'),
  loading: $('[data-loading]'),
  error: $('[data-error]')
};

const state = { products: [], byId: new Map(), loaded: false, pickup: null };
const mobileWizard = window.matchMedia('(max-width: 760px)');

let toastTimer;
function toast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 3500);
}

let storage = null;
try {
  storage = window.localStorage;
} catch (error) {
  console.warn('El almacenamiento local no está disponible.', error);
  toast('No se puede guardar tu pedido en este navegador.');
}
if (storage) {
  try {
    if (storage.getItem(SETTINGS.cartStorageKey) === null) {
      const legacyCart = storage.getItem(SETTINGS.legacyCartStorageKey);
      if (legacyCart !== null) storage.setItem(SETTINGS.cartStorageKey, legacyCart);
    }
  } catch (error) {
    console.warn('No se pudo recuperar el pedido guardado.', error);
    toast('No se pudo recuperar el pedido guardado.');
  }
}

const cart = createCart({
  storage,
  key: SETTINGS.cartStorageKey,
  onError: (message, error) => { console.warn(message, error); toast(message); }
});

function setupContact() {
  try {
    const url = buildWhatsAppUrl(SETTINGS.whatsappNumber, '¡Hola! Quiero consultar por los helados.');
    els.contactLinks.forEach((link) => { link.href = url; link.hidden = false; });
    els.contactWarning.hidden = true;
    return true;
  } catch (error) {
    console.warn('WhatsApp no configurado:', error.message);
    els.contactWarning.hidden = false;
    return false;
  }
}
const hasWhatsApp = setupContact();

function selectedPortionId() {
  return $('[data-ice-cream-portion]:checked', els.iceCreamPortions)?.value || '';
}

function updateIceCreamSelection() {
  const selected = $$('[data-ice-cream-flavor]:checked', els.iceCreamFlavors);
  const portion = state.byId.get(selectedPortionId());
  const limit = portion?.maxFlavors || 0;
  const exceedsLimit = selected.length > limit;
  els.iceCreamCount.textContent = portion ? `${selected.length} de ${limit}` : String(selected.length);
  els.flavorGuidance.textContent = portion ? `Podés elegir entre 1 y ${limit} sabores.` : 'Primero elegí un tamaño.';
  els.flavorError.hidden = !exceedsLimit;
  els.flavorError.textContent = exceedsLimit ? `Este tamaño permite hasta ${limit} sabores. Quitá ${selected.length - limit} para continuar.` : '';
  els.iceCreamSubmit.disabled = selected.length === 0 || !portion || exceedsLimit;
  els.wizardSubmit.disabled = els.iceCreamSubmit.disabled;
  els.wizardNextPortion.disabled = !portion;
  els.wizardNextFlavors.disabled = els.iceCreamSubmit.disabled;
  els.wizardPortion.textContent = portion ? `Tu tamaño: ${portion.label} · ${formatMoney(portion.price)}` : '';
  els.wizardSummaryPortion.textContent = portion?.label || '';
  els.wizardSummaryPrice.textContent = portion ? formatMoney(portion.price) : '';
  els.wizardSummaryFlavors.textContent = selected.map((input) => input.value).join(', ');
  $$('[data-ice-cream-flavor]:not(:checked)', els.iceCreamFlavors)
    .forEach((input) => { input.disabled = !portion || selected.length >= limit; });
}

function orderMessage() {
  return buildOrderMessage(cart.items, state.byId, SETTINGS.businessName, state.pickup);
}

function openPickupDetails() {
  els.pickupError.hidden = true;
  els.locationStatus.hidden = true;
  els.locationLink.hidden = true;
  els.locationLink.removeAttribute('href');
  for (const key of ['name', 'dock', 'river', 'mapsUrl']) {
    els.pickupForm.elements.namedItem(key).value = state.pickup?.[key] || '';
  }
  els.pickupDialog.showModal();
}

function useCurrentLocation() {
  els.pickupError.hidden = true;
  els.locationStatus.hidden = true;
  els.locationLink.hidden = true;
  els.locationLink.removeAttribute('href');
  if (!window.isSecureContext || !navigator.geolocation) {
    els.pickupError.textContent = 'La ubicación requiere HTTPS y un navegador compatible. Podés pegar el enlace de Google Maps manualmente.';
    els.pickupError.hidden = false;
    return;
  }
  // Reserve the tab during the click so asynchronous permission does not block it.
  const mapsWindow = window.open('about:blank', '_blank');
  if (mapsWindow) mapsWindow.opener = null;
  const submit = $('[type="submit"]', els.pickupForm);
  els.useLocation.disabled = true;
  submit.disabled = true;
  els.useLocation.textContent = 'Buscando tu ubicación…';
  els.useLocation.setAttribute('aria-busy', 'true');
  els.locationStatus.textContent = 'Autorizá el acceso a tu ubicación en el navegador.';
  els.locationStatus.hidden = false;

  function finish() {
    els.useLocation.disabled = false;
    submit.disabled = false;
    els.useLocation.textContent = 'Usar mi ubicación actual';
    els.useLocation.removeAttribute('aria-busy');
  }
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    const url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${coords.latitude},${coords.longitude}`)}`;
    els.pickupForm.elements.namedItem('mapsUrl').value = url;
    els.locationLink.href = url;
    els.locationLink.hidden = false;
    const canNavigate = mapsWindow && !mapsWindow.closed;
    if (canNavigate) mapsWindow.location.replace(url);
    els.locationStatus.textContent = canNavigate
      ? 'Ubicación agregada. Revisá en Google Maps que el punto sea correcto.'
      : 'Ubicación agregada. Tocá «Abrir en Google Maps» para revisarla; la pestaña no se pudo abrir.';
    finish();
  }, (error) => {
    if (mapsWindow && !mapsWindow.closed) mapsWindow.close();
    const reason = error.code === 1 ? 'No se autorizó el acceso a tu ubicación.'
      : error.code === 3 ? 'Se agotó el tiempo para obtener tu ubicación.'
        : 'No se pudo obtener tu ubicación.';
    els.locationStatus.hidden = true;
    els.pickupError.textContent = `${reason} Podés reintentar o pegar el enlace de Google Maps manualmente.`;
    els.pickupError.hidden = false;
    finish();
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
}

function showWizardStep(step, focus = false) {
  els.builder.dataset.wizardStep = String(step);
  els.wizardProgress.textContent = step === 4 ? '¡Listo para disfrutar!' : `Paso ${step} de 3`;
  els.wizardIndicators.forEach((indicator) => {
    if (Number(indicator.dataset.wizardIndicator) === step) indicator.setAttribute('aria-current', 'step');
    else indicator.removeAttribute('aria-current');
  });
  if (focus && mobileWizard.matches) {
    const heading = els.wizardPanels.find((panel) => Number(panel.dataset.wizardPanel) === step).querySelector('[data-wizard-heading]');
    heading.focus({ preventScroll: true });
    els.builder.scrollIntoView({ block: 'start', behavior: 'auto' });
  }
}

function renderIceCreamOptions(data) {
  els.iceCreamPortions.innerHTML = data.portions.map((portion) => `
    <label class="portion-card">
      <input type="radio" name="ice-cream-portion" data-ice-cream-portion value="${escapeHtml(portion.id)}" required>
      <span class="portion-card-copy"><strong>${escapeHtml(portion.label)}</strong><small>Hasta ${portion.maxFlavors} sabores</small></span>
      <span class="portion-card-price">${formatMoney(portion.price)}</span>
    </label>`).join('');
  els.priceCards.innerHTML = data.portions.map((portion) => `
    <article class="price-card ${portion.label === '2 kg' ? 'price-card-featured' : ''}">
      <span>Hasta ${portion.maxFlavors} sabores${portion.label === '2 kg' ? ' · Promo especial' : ''}</span>
      <h3>${escapeHtml(portion.label)}</h3>
      <strong>${formatMoney(portion.price)}</strong>
    </article>`).join('');
  els.iceCreamFlavors.innerHTML = data.flavors.map((group) => {
    const textureClass = FLAVOR_TEXTURE_CLASSES[group.category];
    if (!textureClass) throw new Error(`No hay una textura para la categoría ${group.category}.`);
    const flavors = group.names.map((name) => {
      return `
        <label class="flavor-option" data-flavor="${escapeHtml(name)}">
          <input type="checkbox" data-ice-cream-flavor value="${escapeHtml(name)}">
          <span class="flavor-scoop" aria-hidden="true"></span>
          <span>${escapeHtml(name)}</span>
        </label>`;
    }).join('');
    return `
      <fieldset class="ice-cream-flavor-group ${textureClass}">
        <legend>${escapeHtml(group.category)}</legend>
        <div>${flavors}</div>
      </fieldset>`;
  }).join('');
  els.iceCreamExtras.innerHTML = data.extras.map((extra) => `
    <article class="ice-cream-extra">
      <span class="extra-icon" aria-hidden="true">${extra.id === 'extra-cucurucho' ? '◢' : '◫'}</span>
      <div><strong>${escapeHtml(extra.name)}</strong><span>${formatMoney(extra.price)}</span></div>
      <button class="button button-outline" type="button" data-add-ice-cream-extra="${escapeHtml(extra.id)}">Sumar</button>
    </article>`).join('');
}

function cartItemHtml(item, index) {
  const product = state.byId.get(item.id);
  if (!product) throw new Error('El pedido contiene un artículo que ya no está disponible.');
  const options = item.options?.length
    ? `<p class="cart-item-options">Gustos: ${item.options.map(escapeHtml).join(', ')}</p>`
    : '';
  return `<li class="cart-item">
    <div><p class="cart-item-name">${escapeHtml(product.name)}</p>${options}<p class="cart-item-price">${formatMoney(product.price)}</p></div>
    <button class="cart-remove" type="button" data-cart-remove="${index}" aria-label="Quitar ${escapeHtml(product.name)} de tu pedido">Quitar</button>
    <div class="stepper" role="group" aria-label="Cantidad de ${escapeHtml(product.name)}">
      <button class="step" type="button" data-cart-dec="${index}" aria-label="Quitar una unidad de ${escapeHtml(product.name)}">−</button>
      <label><span class="visually-hidden">Unidades de ${escapeHtml(product.name)}</span><input class="qty-input" inputmode="numeric" type="text" data-cart-qty="${index}" value="${item.quantity}"></label>
      <button class="step" type="button" data-cart-inc="${index}" aria-label="Agregar una unidad de ${escapeHtml(product.name)}" ${item.quantity >= MAX_QUANTITY ? 'disabled' : ''}>+</button>
    </div>
    <strong class="cart-item-subtotal">${formatMoney(product.price * item.quantity)}</strong>
  </li>`;
}

function renderCart() {
  if (!state.loaded) return;
  const active = document.activeElement;
  const focusAttribute = active && els.cartList.contains(active)
    ? ['data-cart-inc', 'data-cart-dec', 'data-cart-qty', 'data-cart-remove'].find((name) => active.hasAttribute(name))
    : null;
  const focusId = focusAttribute ? active.getAttribute(focusAttribute) : null;
  const items = cart.items;
  const empty = !items.length;
  els.cartEmpty.hidden = !empty;
  els.cartList.innerHTML = items.map(cartItemHtml).join('');
  if (focusAttribute) {
    const match = $$(`[${focusAttribute}]`, els.cartList).find((element) => element.getAttribute(focusAttribute) === focusId);
    if (match && !match.disabled) match.focus();
    else if (els.dialog.open) $('[data-close-cart]', els.dialog).focus();
  }
  els.cartCount.hidden = empty;
  els.cartCount.textContent = String(cart.totalUnits);
  els.clearCart.hidden = empty;
  els.copyOrder.disabled = empty || !state.pickup;
  if (empty) els.manualCopy.hidden = true;

  const subtotal = items.reduce((sum, item) => sum + state.byId.get(item.id).price * item.quantity, 0);
  els.cartEstimate.hidden = empty;
  els.estimateLabel.textContent = 'Total estimado';
  els.estimateValue.textContent = formatMoney(subtotal);

  if (empty || !hasWhatsApp || !state.pickup) {
    els.sendOrder.removeAttribute('href');
    els.sendOrder.setAttribute('aria-disabled', 'true');
  } else {
    els.sendOrder.href = buildWhatsAppUrl(SETTINGS.whatsappNumber, orderMessage());
    els.sendOrder.setAttribute('aria-disabled', 'false');
  }
  if (!els.manualCopy.hidden && !empty && state.pickup) els.copyText.value = orderMessage();
}

function updateCart() {
  renderCart();
}

function showLimit(limit) {
  toast(`Podés consultar hasta ${formatQuantity(limit)} por artículo.`);
}

function changeCartQuantity(index, amount) {
  const item = cart.items[Number(index)];
  const product = item && state.byId.get(item.id);
  if (!item || !product) return;
  const result = cart.setQuantity(product, item.quantity + amount, item.options);
  if (result.limited) showLimit(result.limit);
}

function commitQuantity(input) {
  const item = cart.items[Number(input.dataset.cartQty)];
  const product = item && state.byId.get(item.id);
  if (!item || !product) return;
  const raw = input.value.trim();
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    toast('Ingresá una cantidad entera.');
    input.value = String(item.quantity);
    return;
  }
  const result = cart.setQuantity(product, Number(raw), item.options);
  if (result.limited) showLimit(result.limit);
  if (document.contains(input)) input.value = String(result.quantity);
}

function addExtra(productId) {
  const product = state.byId.get(productId);
  if (!product) return;
  const result = cart.add(product);
  if (result.limited) showLimit(result.limit);
  else toast('Extra agregado a tu pedido.');
}

function bindEvents() {
  els.pickupDialog.addEventListener('cancel', (event) => {
    if (!state.pickup || els.useLocation.disabled) event.preventDefault();
  });
  els.useLocation.addEventListener('click', useCurrentLocation);
  els.pickupForm.addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      state.pickup = normalizePickupDetails(Object.fromEntries(new FormData(els.pickupForm)));
    } catch (error) {
      els.pickupError.textContent = error.message;
      els.pickupError.hidden = false;
      return;
    }
    els.pickupSummary.textContent = `${state.pickup.name} · Muelle: ${state.pickup.dock} · Río: ${state.pickup.river}${state.pickup.mapsUrl ? ' · Google Maps incluido' : ''}`;
    els.pickupDialog.close();
    renderCart();
  });
  $('[data-edit-pickup]').addEventListener('click', openPickupDetails);
  els.iceCreamFields.addEventListener('change', (event) => {
    if (event.target.matches('[data-ice-cream-portion], [data-ice-cream-flavor]')) updateIceCreamSelection();
  });
  $('[data-clear-flavors]').addEventListener('click', () => {
    els.iceCreamFlavors.querySelectorAll('[data-ice-cream-flavor]').forEach((input) => {
      input.checked = false;
      input.disabled = false;
    });
    updateIceCreamSelection();
  });
  els.wizardNextPortion.addEventListener('click', () => {
    if (selectedPortionId()) showWizardStep(2, true);
  });
  els.wizardNextFlavors.addEventListener('click', () => {
    if (!els.wizardNextFlavors.disabled) showWizardStep(3, true);
  });
  $$('[data-wizard-back]').forEach((button) => button.addEventListener('click', () => {
    showWizardStep(Number(button.dataset.wizardBack), true);
  }));
  $('[data-wizard-restart]').addEventListener('click', () => showWizardStep(1, true));
  mobileWizard.addEventListener('change', () => showWizardStep(1));
  els.iceCreamForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const portion = state.byId.get(selectedPortionId());
    const flavors = $$('[data-ice-cream-flavor]:checked', els.iceCreamFlavors).map((input) => input.value);
    if (!portion || !flavors.length || flavors.length > portion.maxFlavors) {
      toast(portion ? `Elegí entre 1 y ${portion.maxFlavors} sabores para este tamaño.` : 'Elegí un tamaño antes de continuar.');
      return;
    }
    const result = cart.add(portion, 1, flavors);
    if (result.limited) {
      showLimit(result.limit);
      return;
    }
    if (mobileWizard.matches) showWizardStep(4, true);
    else toast('Helado agregado a tu pedido.');
    els.iceCreamFlavors.querySelectorAll('[data-ice-cream-flavor]').forEach((input) => { input.checked = false; });
    updateIceCreamSelection();
  });
  els.iceCreamExtras.addEventListener('click', (event) => {
    const button = event.target.closest('[data-add-ice-cream-extra]');
    if (button) addExtra(button.dataset.addIceCreamExtra);
  });

  $$('[data-open-cart]').forEach((button) => button.addEventListener('click', () => {
    if (!els.dialog.open) els.dialog.showModal();
  }));
  $$('[data-close-cart]').forEach((button) => button.addEventListener('click', () => els.dialog.close()));
  els.dialog.addEventListener('click', (event) => { if (event.target === els.dialog) els.dialog.close(); });
  els.cartList.addEventListener('click', (event) => {
    const inc = event.target.closest('[data-cart-inc]');
    const dec = event.target.closest('[data-cart-dec]');
    const remove = event.target.closest('[data-cart-remove]');
    if (inc) changeCartQuantity(inc.dataset.cartInc, 1);
    else if (dec) changeCartQuantity(dec.dataset.cartDec, -1);
    else if (remove) {
      const item = cart.items[Number(remove.dataset.cartRemove)];
      if (item) cart.remove(item.id, item.options);
    }
  });
  els.cartList.addEventListener('change', (event) => {
    if (event.target.matches('[data-cart-qty]')) commitQuantity(event.target);
  });
  els.cartList.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('[data-cart-qty]')) {
      event.preventDefault();
      event.target.blur();
    }
  });
  els.clearCart.addEventListener('click', () => {
    if (!cart.isEmpty() && window.confirm('¿Vaciar todo tu pedido de helados?')) cart.clear();
  });
  els.copyOrder.addEventListener('click', async () => {
    if (cart.isEmpty() || !state.pickup) return;
    const message = orderMessage();
    try {
      if (!navigator.clipboard?.writeText) throw new Error('El portapapeles no está disponible.');
      await navigator.clipboard.writeText(message);
      els.manualCopy.hidden = true;
      toast('Pedido copiado.');
    } catch (error) {
      console.warn('No se pudo copiar automáticamente.', error);
      els.copyText.value = message;
      els.manualCopy.hidden = false;
      els.copyText.focus();
      els.copyText.select();
      toast('Seleccioná y copiá el texto de tu pedido.');
    }
  });
  window.addEventListener('storage', (event) => {
    if (event.key === SETTINGS.cartStorageKey && state.loaded) {
      const result = cart.reload(state.products);
      if (result.removed) toast('Se quitaron artículos no disponibles o que superan el límite de sabores. Volvé a armarlos.');
    }
  });
  $('[data-retry]').addEventListener('click', () => location.reload());
}

async function init() {
  bindEvents();
  openPickupDetails();
  cart.subscribe(updateCart);
  try {
    const response = await fetch('data/helados.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.portions.some((portion) => !Number.isInteger(portion.maxFlavors) || portion.maxFlavors < 1 || portion.maxFlavors > MAX_FLAVORS)) {
      throw new Error('Los límites de sabores de las presentaciones son inválidos.');
    }
    state.products = [...data.portions, ...data.extras].map((product) => ({
      ...product,
      category: 'Helados'
    }));
    state.byId = new Map(state.products.map((product) => [product.id, product]));
    if (state.byId.size !== state.products.length) throw new Error('Hay artículos repetidos en los datos de helados.');
    state.loaded = true;
    const result = cart.syncWithCatalog(state.products);
    if (result.removed) toast('Se quitaron artículos no disponibles o que superan el límite de sabores. Volvé a armarlos.');

    renderIceCreamOptions(data);
    els.iceCreamFields.disabled = false;
    updateIceCreamSelection();
    $$('[data-open-cart]').forEach((button) => { button.disabled = false; });
    showWizardStep(1);
    els.builder.dataset.wizardReady = 'true';
    els.loading.hidden = true;
    renderCart();
  } catch (error) {
    console.error('No se pudieron cargar los helados.', error);
    els.loading.hidden = true;
    els.error.hidden = false;
  }
}

init();
