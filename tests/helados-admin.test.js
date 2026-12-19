import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { publicHelados, validateHelados } from '../js/lib/helados.js';
import { createLocalServer } from '../tools/servidor-local.mjs';

const initial = {
  portions: [
    { id: 'helado-1', name: 'Helado · 1/4 kg', label: '1/4 kg', price: 7000, maxFlavors: 2 }
  ],
  flavors: [
    { category: 'Cremas', names: ['Vainilla', 'Frutilla a la crema'] }
  ],
  extras: [
    { id: 'vasitos', name: '5 vasitos', price: 1000 }
  ],
  disabledFlavors: ['Vainilla']
};

test('los helados se validan y ocultan sabores o artículos deshabilitados', () => {
  const value = validateHelados(structuredClone(initial));
  const visible = publicHelados(value);
  assert.deepEqual(visible.flavors[0].names, ['Frutilla a la crema']);
  assert.throws(() => validateHelados({
    ...initial,
    flavors: [{ category: 'Cremas', names: ['Vainilla', 'Vainilla'] }]
  }), /repetido/);
  assert.throws(() => validateHelados({
    ...initial,
    disabledFlavors: ['Chocolate']
  }), /deshabilitados/);
});

test('el servidor local lee y guarda data/helados.json con control de versión', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'favela-helados-test-'));
  const data = join(root, 'data');
  const path = join(data, 'helados.json');
  await mkdir(data);
  await writeFile(path, JSON.stringify(initial), 'utf8');
  const server = createLocalServer({ root, heladosPath: path });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const first = await fetch(`${base}/api/helados`);
  const revision = first.headers.get('etag');
  assert.deepEqual(await first.json(), initial);
  const changed = structuredClone(initial);
  changed.portions[0].price = 8000;
  changed.flavors[0].names.push('Chocolate');
  const saved = await fetch(`${base}/api/helados`, {
    method: 'PUT',
    headers: { Origin: base, 'Content-Type': 'application/json', 'If-Match': revision },
    body: JSON.stringify(changed)
  });
  assert.equal(saved.status, 200);
  assert.equal(JSON.parse(await readFile(path, 'utf8')).portions[0].price, 8000);
  const stale = await fetch(`${base}/api/helados`, {
    method: 'PUT',
    headers: { Origin: base, 'Content-Type': 'application/json', 'If-Match': revision },
    body: JSON.stringify(changed)
  });
  assert.equal(stale.status, 409);
});
