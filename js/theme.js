const STORAGE_KEY = 'favela-almacen-color-scheme-v1';
const LEGACY_STORAGE_KEY = 'el-hornero-color-scheme-v1';
const themes = {
  favela: '#15252f',
  noche: '#101d25',
  bosque: '#142e25',
  catalogo: '#ffffff',
  tierra: '#49281f',
  violeta: '#271d3b'
};
const picker = document.querySelector('[data-theme-picker]');
const choices = [...document.querySelectorAll('input[name="color-scheme"]')];
const status = document.querySelector('[data-theme-status]');
let storage = null;

function report(message, error) {
  console.warn(message, error);
  if (status) {
    status.textContent = message;
    status.hidden = false;
  }
}

function applyTheme(name) {
  if (!Object.hasOwn(themes, name)) {
    console.warn('Esquema de colores desconocido:', name);
    name = 'favela';
  }
  document.documentElement.dataset.theme = name;
  choices.forEach((choice) => { choice.checked = choice.value === name; });
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = themes[name];
}

let saved = null;
try {
  storage = window.localStorage;
  saved = storage.getItem(STORAGE_KEY);
  if (!saved) {
    const legacy = storage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      saved = legacy === 'bosque' ? 'favela' : legacy;
      storage.setItem(STORAGE_KEY, saved);
    }
  }
} catch (error) {
  report('No se pudo recordar la paleta en este navegador.', error);
}
applyTheme(saved || 'favela');

picker?.addEventListener('change', (event) => {
  if (!event.target.matches('input[name="color-scheme"]')) return;
  const name = event.target.value;
  applyTheme(name);
  try {
    if (!storage) throw new Error('Almacenamiento no disponible.');
    storage.setItem(STORAGE_KEY, name);
    if (status) status.hidden = true;
  } catch (error) {
    report('No se pudo guardar la paleta en este navegador.', error);
  }
});

document.addEventListener('click', (event) => {
  if (picker?.open && !picker.contains(event.target)) picker.open = false;
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && picker?.open) {
    picker.open = false;
    picker.querySelector('summary').focus();
  }
});
window.addEventListener('storage', (event) => {
  if (event.key === STORAGE_KEY) applyTheme(event.newValue || 'favela');
});
