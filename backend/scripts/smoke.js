require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const API = `http://localhost:${process.env.PORT || 4000}`;

(async () => {
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY);
  const { data, error } = await supabase.auth.signInWithPassword({ email: process.env.TEST_EMAIL, password: process.env.TEST_PASSWORD });
  if (error) throw new Error('Login failed: ' + error.message);
  const call = async (method, path, expected, body) => {
    const res = await fetch(API + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
      body: body && JSON.stringify(body),
    });
    const json = res.status === 204 ? null : await res.json();
    if (res.status !== expected) throw new Error(`${method} ${path}: got ${res.status} ${JSON.stringify(json)}`);
    console.log('PASS', method, path, res.status);
    return json;
  };
  const stockOf = async (id) => (await call('GET', '/products', 200)).find((p) => p.id === id).stock;

  if (!(await call('GET', '/me', 200)).settings) await call('POST', '/business', 201, { businessName: 'Test Shop' });
  await call('PUT', '/settings', 200, { phone: '0200000000' });
  const product = { name: 'Test item', sku: 'T-' + Date.now(), category: 'Other', price: 2, cost: 1, reorderLevel: 5 };
  const p = await call('POST', '/products', 201, { ...product, stock: 10 });
  await call('PUT', `/products/${p.id}`, 200, product);
  await call('POST', '/movements', 201, { productId: p.id, type: 'in', quantity: 5, reason: 'Restock from supplier' });
  const sale = { productId: p.id, quantity: 3, payment: 'Cash', status: 'Pending', date: new Date().toISOString().slice(0, 10) };
  const s = await call('POST', '/sales', 201, sale);
  await call('POST', '/sales', 400, { ...sale, quantity: 999 });
  if (await stockOf(p.id) !== 12) throw new Error('Stock should be 12');
  await call('PATCH', `/sales/${s.id}`, 200, { status: 'Refunded' });
  if (await stockOf(p.id) !== 15) throw new Error('Refund should restore stock to 15');
  const e = await call('POST', '/expenses', 201, { date: sale.date, description: 'Test', category: 'Other', amount: 1, payment: 'Cash' });
  for (const path of ['/sales', '/movements', '/expenses']) await call('GET', path, 200);
  await call('DELETE', `/expenses/${e.id}`, 204);
  await call('DELETE', `/products/${p.id}`, 204);
  console.log('ALL TESTS PASSED');
})().catch((err) => { console.error('FAIL', err.message); process.exit(1); });
