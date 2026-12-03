import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { get as httpGet } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalServer } from '../tools/servidor-local.mjs';

const WEBP = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAUAAAAdQjyLXo/+BiOh/AAA=', 'base64');
const ANIMATED_WEBP = Buffer.concat([
  Buffer.from('RIFF'), Buffer.from([22, 0, 0, 0]), Buffer.from('WEBPVP8X'), Buffer.from([10, 0, 0, 0, 0x02]), Buffer.alloc(9)
]);

test('el servidor local valida, protege y versiona los guardados del catálogo', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'favela-almacen-test-'));
  const data = join(root, 'data');
  const path = join(data, 'catalog.json');
  const heladosPath = join(data, 'helados.json');
  await mkdir(data);
  const initial = {
    schemaVersion: 1, source: 'Inventario', sourceExportedAt: '2026-11-11T13:00:00Z',
    updatedAt: null, categories: ['Almacén'],
    products: [
      { id: 'uno', name: 'Yerba', brand: '', category: 'Almacén', image: null, price: 500, stock: 0, credit: null },
      { id: 'dos', name: 'Arroz', brand: 'Marca', category: 'Almacén', image: null, price: 845, stock: 7, credit: null },
      { id: 'tres', name: 'Harina', brand: '', category: 'Almacén', image: null, price: null, credit: null }
    ]
  };
  await writeFile(path, JSON.stringify(initial), 'utf8');
  await writeFile(heladosPath, JSON.stringify({ portions: [{ id: 'helado-cuarto' }] }), 'utf8');
  const server = createLocalServer({ root });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await unlink(path);
    await unlink(heladosPath);
    await rmdir(data);
    await rmdir(root);
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const url = `${base}/api/catalog`;
  const get = await fetch(url);
  assert.equal(get.status, 200);
  const revision = get.headers.get('etag');
  assert.ok(revision);
  assert.equal((await get.json()).products[0].stock, 0);
  const helados = await fetch(`${base}/data/helados.json`);
  assert.equal(helados.status, 200);
  assert.equal(helados.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.deepEqual(await helados.json(), { portions: [{ id: 'helado-cuarto' }] });
  assert.equal((await fetch(`${base}/tools/servidor-local.mjs`)).status, 404);
  const foreignHostStatus = await new Promise((resolve, reject) => {
    const request = httpGet(url, { headers: { Host: 'otro-sitio.example' } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('error', reject);
  });
  assert.equal(foreignHostStatus, 403);

  const changed = structuredClone(initial);
  changed.products[0].price = 1250.5;
  const headers = { 'Content-Type': 'application/json', 'If-Match': revision };
  const invalidOrigin = await fetch(url, { method: 'PUT', headers: { ...headers, Origin: 'https://otro-sitio.example' }, body: JSON.stringify(changed) });
  assert.equal(invalidOrigin.status, 403);
  const withoutOrigin = await fetch(url, { method: 'PUT', headers, body: JSON.stringify(changed) });
  assert.equal(withoutOrigin.status, 403);
  const tooLarge = await fetch(url, { method: 'PUT', headers: { ...headers, Origin: base }, body: 'x'.repeat(4 * 1024 * 1024 + 1) });
  assert.equal(tooLarge.status, 413);

  const save = () => fetch(url, {
    method: 'PUT',
    headers: { ...headers, Origin: base },
    body: JSON.stringify({ baseUpdatedAt: null, force: false, catalog: changed })
  });
  const results = await Promise.all([save(), save()]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
  const currentResponse = await fetch(url);
  const currentRevision = currentResponse.headers.get('etag');
  const current = await currentResponse.json();
  assert.equal(current.products[0].stock, 0);
  assert.equal(current.products[0].price, 1250.5);
  assert.deepEqual(current.products[1], initial.products[1]);
  assert.deepEqual(current.products[2], initial.products[2]);
  assert.ok(current.updatedAt);

  current.products[0].price = -1;
  const invalid = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'If-Match': currentRevision, Origin: base },
    body: JSON.stringify(current)
  });
  assert.equal(invalid.status, 400);
  assert.equal(JSON.parse(await readFile(path, 'utf8')).products[0].price, 1250.5);
});

test('el servidor local guarda las imágenes subidas como WebP sin pisar otras fotos', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'favela-almacen-test-'));
  const server = createLocalServer({ root });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await rm(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const upload = (name, body, headers = {}) => fetch(`${base}/api/upload?name=${name}`, {
    method: 'PUT',
    headers: { Origin: base, 'Content-Type': 'image/webp', ...headers },
    body
  });

  const created = await upload('yerba-mate', WEBP);
  assert.equal(created.status, 201);
  const { path } = await created.json();
  assert.match(path, /^assets\/products\/yerba-mate-[a-f0-9]{12}\.webp$/);
  assert.deepEqual(await readFile(join(root, path)), WEBP);
  const served = await fetch(`${base}/${path}`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/webp');

  assert.equal((await upload('yerba-mate', WEBP)).status, 200);
  assert.equal((await upload('../fuera', WEBP)).status, 400);
  assert.equal((await upload('Yerba%20Mate', WEBP)).status, 400);
  assert.equal((await upload('yerba', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).status, 415);
  assert.equal((await upload('yerba', ANIMATED_WEBP)).status, 415);
  assert.equal((await upload('yerba', WEBP, { 'Content-Type': 'image/png' })).status, 415);
  assert.equal((await upload('yerba', WEBP, { Origin: 'https://otro-sitio.example' })).status, 403);
  assert.equal((await upload('yerba', Buffer.alloc(1024 * 1024 + 1))).status, 413);
  assert.equal((await fetch(`${base}/api/upload?name=yerba`)).status, 405);
  assert.equal((await readdir(join(root, 'assets', 'products'))).length, 1);
});
