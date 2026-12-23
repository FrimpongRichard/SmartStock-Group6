require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { z } = require('zod');
const { createClient } = require('@supabase/supabase-js');

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const app = express();
app.use(cors({ origin: process.env.FRONTEND_URL || 'http://localhost:5173' }));
app.use(express.json({ limit: '100kb' }));

const fail = (status, message) => Object.assign(new Error(message), { status });
const run = async (query) => {
  const { data, error } = await query;
  if (!error) return data;
  if (error.code === 'P0001') throw fail(400, error.message);
  if (error.code === '23505') throw fail(409, 'That already exists (is the SKU in use?)');
  if (error.code === 'PGRST116') throw fail(404, 'Not found');
  if (error.code === '22P02') throw fail(400, 'Invalid id');
  throw error;
};

const text = z.string().trim().min(1);
const money = z.number().nonnegative();
const count = z.number().int().nonnegative();
const qty = z.number().int().positive();
const date = z.string().date();
const payment = z.enum(['Mobile Money', 'Cash', 'Card']);
const status = z.enum(['Completed', 'Pending', 'Refunded']);
const Product = z.object({ name: text, sku: text, category: text, price: money, cost: money, reorderLevel: count });
const NewProduct = Product.extend({ stock: count });
const Stock = z.object({ productId: z.string().uuid(), type: z.enum(['in', 'out']), quantity: qty, reason: text, note: z.string().optional() });
const Sale = z.object({ productId: z.string().uuid(), quantity: qty, customer: z.string().optional(), payment, status, date });
const Expense = z.object({ date, description: text, category: text, amount: z.number().positive(), paidTo: z.string().optional(), payment });

// Database rows -> the names the frontend already uses
const toProduct = (p) => ({ id: p.id, name: p.name, sku: p.sku, category: p.category, price: p.price, cost: p.cost, stock: p.stock, reorderLevel: p.reorder_level });
const toSale = (s) => ({
  id: s.id, invoice: `INV-${s.number}`, date: s.date, customer: s.customer, productId: s.product_id,
  productName: s.products.name, category: s.products.category, quantity: s.quantity, unitPrice: s.unit_price,
  unitCost: s.unit_cost, total: Math.round(s.unit_price * s.quantity * 100) / 100, payment: s.payment, status: s.status,
});
const toMovement = (m) => ({ id: m.id, productId: m.product_id, productName: m.products.name, type: m.type, quantity: m.quantity, reason: m.reason, note: m.note, date: m.date });
const toExpense = (e) => ({ id: e.id, date: e.date, description: e.description, category: e.category, amount: e.amount, paidTo: e.paid_to, payment: e.payment });

app.get('/health', (req, res) => res.json({ ok: true }));

app.use(async (req, res, next) => {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  if (!token) throw fail(401, 'Please log in');
  const { data, error } = await db.auth.getUser(token);
  if (error) throw fail(401, 'Please log in');
  req.user = data.user;
  next();
});

const findBusiness = (req) => run(db.from('businesses').select().eq('owner_id', req.user.id).maybeSingle());

app.post('/business', async (req, res) => {
  const settings = z.object({ businessName: text }).passthrough().parse(req.body);
  const b = await run(db.from('businesses').insert({ owner_id: req.user.id, settings }).select().single());
  res.status(201).json(b.settings);
});
app.get('/me', async (req, res) => {
  const b = await findBusiness(req);
  res.json({ email: req.user.email, settings: b && b.settings });
});

app.use(async (req, res, next) => {
  req.business = await findBusiness(req);
  if (!req.business) throw fail(403, 'Create your business first');
  next();
});

const own = (req, table, columns = '*') => db.from(table).select(columns).eq('business_id', req.business.id);
const products = (req) => own(req, 'products').eq('is_active', true);
const rpc = (req, name, args) => run(db.rpc(name, { p_business: req.business.id, ...args }));

app.put('/settings', async (req, res) => {
  const changes = z.record(z.string(), z.unknown()).parse(req.body);
  const settings = { ...req.business.settings, ...changes };
  await run(db.from('businesses').update({ settings }).eq('id', req.business.id).select().single());
  res.json(settings);
});

app.get('/products', async (req, res) => res.json((await run(products(req).order('name'))).map(toProduct)));
app.post('/products', async (req, res) => {
  const b = NewProduct.parse(req.body);
  const row = await rpc(req, 'add_product', {
    p_name: b.name, p_sku: b.sku, p_category: b.category, p_price: b.price, p_cost: b.cost,
    p_stock: b.stock, p_reorder: b.reorderLevel,
  });
  res.status(201).json(toProduct(row));
});
const changeProduct = (req, values) =>
  run(db.from('products').update(values).eq('id', req.params.id).eq('business_id', req.business.id)
    .eq('is_active', true).select().single());
app.put('/products/:id', async (req, res) => {
  const { reorderLevel, ...rest } = Product.parse(req.body);
  res.json(toProduct(await changeProduct(req, { ...rest, reorder_level: reorderLevel })));
});
app.delete('/products/:id', async (req, res) => {
  await changeProduct(req, { is_active: false });
  res.status(204).end();
});

app.get('/movements', async (req, res) =>
  res.json((await run(own(req, 'stock_movements', '*, products(name)').order('id', { ascending: false }))).map(toMovement)));
app.post('/movements', async (req, res) => {
  const b = Stock.parse(req.body);
  await rpc(req, 'adjust_stock', { p_product: b.productId, p_type: b.type, p_qty: b.quantity, p_reason: b.reason, p_note: b.note || '' });
  res.status(201).json({ ok: true });
});

const sales = (req) => own(req, 'sales', '*, products(name, category)');
const oneSale = async (req, saleId) => toSale(await run(sales(req).eq('id', saleId).single()));
app.get('/sales', async (req, res) =>
  res.json((await run(sales(req).order('date', { ascending: false }).order('number', { ascending: false }))).map(toSale)));
app.post('/sales', async (req, res) => {
  const b = Sale.parse(req.body);
  const saleId = await rpc(req, 'record_sale', {
    p_product: b.productId, p_qty: b.quantity, p_customer: (b.customer || '').trim() || 'Walk-in customer',
    p_payment: b.payment, p_status: b.status, p_date: b.date,
  });
  res.status(201).json(await oneSale(req, saleId));
});
app.patch('/sales/:id', async (req, res) => {
  const b = z.object({ status }).parse(req.body);
  await rpc(req, 'set_sale_status', { p_sale: req.params.id, p_status: b.status });
  res.json(await oneSale(req, req.params.id));
});

app.get('/expenses', async (req, res) => res.json((await run(own(req, 'expenses').order('date', { ascending: false }))).map(toExpense)));
app.post('/expenses', async (req, res) => {
  const { paidTo, ...rest } = Expense.parse(req.body);
  const row = await run(db.from('expenses').insert({ ...rest, paid_to: paidTo || '', business_id: req.business.id }).select().single());
  res.status(201).json(toExpense(row));
});
app.delete('/expenses/:id', async (req, res) => {
  await run(db.from('expenses').delete().eq('id', req.params.id).eq('business_id', req.business.id).select().single());
  res.status(204).end();
});

app.use((req, res) => res.status(404).json({ error: 'Route not found' }));
app.use((err, req, res, next) => {
  if (err instanceof z.ZodError) {
    return res.status(400).json({ error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(', ') });
  }
  const code = err.status || 500;
  if (code === 500) console.error(err);
  res.status(code).json({ error: code === 500 ? 'Server error' : err.message });
});

const port = process.env.PORT || 4000;
app.listen(port, () => console.log(`SmartStock API on http://localhost:${port}`));
