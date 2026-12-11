// End-to-end check of the whole store against the real database.
// Run with the database up:  npm run db:start && npm test
// It creates its own customer, so it does not disturb the sample customers
// (it does use up a little stock; run `npm run db:reset` to start fresh).
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../server');
const db = require('../db');

class Browser {
  constructor(base) { this.base = base; this.cookies = {}; }
  async send(method, path, form) {
    const headers = {};
    const cookie = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    if (cookie) headers.cookie = cookie;
    let body;
    if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
    const res = await fetch(this.base + path, { method, headers, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';'); const i = pair.indexOf('=');
      this.cookies[pair.slice(0, i)] = pair.slice(i + 1);
    }
    return { status: res.status, location: res.headers.get('location'), text: await res.text() };
  }
  get(path) { return this.send('GET', path); }
  post(path, form) { return this.send('POST', path, form); }
  // POST then follow the redirect, so one-time flash messages can be read.
  async postFollow(path, form) {
    const r = await this.post(path, form);
    assert.ok([301, 302, 303].includes(r.status), `expected redirect from ${path}, got ${r.status}`);
    const next = await this.get(r.location);
    return { ...next, location: r.location };
  }
}

const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const stockOf = async (sku) => (await one('SELECT stock_qty FROM products WHERE sku = $1', [sku])).stock_qty;
const productId = async (sku) => (await one('SELECT product_id FROM products WHERE sku = $1', [sku])).product_id;

test('online retail store, end to end', async (t) => {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { server.close(); await db.pool.end(); });

  const email = `tester.${Date.now()}@example.com`;
  const shopper = new Browser(base);
  const staff = new Browser(base);
  let orderId;

  await t.test('catalog, search, categories and product pages', async () => {
    let r = await shopper.get('/');
    assert.equal(r.status, 200);
    assert.match(r.text, /Wireless Headphones/);
    assert.match(r.text, /Electronics/);

    const electronics = (await one("SELECT category_id FROM categories WHERE name = 'Electronics'")).category_id;
    r = await shopper.get(`/?category=${electronics}`);
    assert.match(r.text, /Wireless Headphones/);
    assert.doesNotMatch(r.text, /Chef Knife/, 'a parent category shows its subcategories only');

    r = await shopper.get('/?q=knife');
    assert.match(r.text, /Chef Knife/);
    assert.doesNotMatch(r.text, /Wireless Headphones/);

    r = await shopper.get(`/products/${await productId('AUD-001')}`);
    assert.equal(r.status, 200);
    assert.match(r.text, /Great sound and battery life/, 'seeded reviews appear');

    assert.equal((await shopper.get('/products/999999')).status, 404);
    assert.equal((await shopper.get('/products/abc')).status, 404);
    assert.equal((await shopper.get("/?q=%27%3B%20DROP%20TABLE%20products%3B--")).status, 200, 'odd input is just data');
  });

  await t.test('cart and orders need a signed-in customer', async () => {
    for (const p of ['/cart', '/orders', '/checkout', '/account']) {
      const r = await shopper.get(p);
      assert.equal(r.status, 302);
      assert.match(r.location, /^\/login/);
    }
  });

  await t.test('register, reject a duplicate email', async () => {
    const r = await shopper.postFollow('/register', { first_name: 'Test', last_name: 'Shopper', email, phone: '' });
    assert.match(r.text, /Your account is ready/);
    assert.match(r.text, /Test/);

    const dup = await new Browser(base).post('/register', { first_name: 'X', last_name: 'Y', email });
    assert.equal(dup.status, 400);
    assert.match(dup.text, /already registered/);
  });

  await t.test('add to cart, with stock limits', async () => {
    const keyboard = await productId('ACC-002'); // 8 in stock in the sample data
    let r = await shopper.postFollow('/cart/add', { product_id: keyboard, quantity: '1' });
    assert.match(r.text, /Added Mechanical Keyboard/);
    r = await shopper.postFollow('/cart/add', { product_id: await productId('ACC-003'), quantity: '2' });
    r = await shopper.postFollow('/cart/add', { product_id: keyboard, quantity: '10' });
    assert.match(r.text, /Only \d+ of Mechanical Keyboard in stock/, 'cart is capped at available stock');
    // put the keyboard back to exactly one
    await shopper.post('/cart/update', { product_id: keyboard, quantity: '1' });
    r = await shopper.get('/cart');
    assert.match(r.text, /Mechanical Keyboard/);
    assert.match(r.text, /Laptop Stand/);
  });

  await t.test('cart total is computed by the database', async () => {
    const r = await shopper.get('/cart');
    assert.match(r.text, /\$142\.50/); // 1 x 74.00 + 2 x 34.25
  });

  await t.test('checkout needs an address, then places a pending order and takes stock', async () => {
    let r = await shopper.get('/checkout');
    assert.match(r.text, /Add a delivery address/);
    r = await shopper.postFollow('/account/addresses', { street: '1 Test Way', city: 'Caldwell', state: 'nj', postal_code: '07006', return: 'checkout' });
    assert.match(r.text, /Address saved/);
    assert.match(r.text, /1 Test Way/);

    const before = { kb: await stockOf('ACC-002'), stand: await stockOf('ACC-003') };
    const addr = (await one('SELECT address_id FROM addresses a JOIN customers c USING (customer_id) WHERE c.email = $1', [email])).address_id;
    r = await shopper.postFollow('/checkout', { address_id: addr });
    assert.match(r.location, /^\/orders\/\d+$/);
    orderId = Number(r.location.split('/').pop());
    assert.match(r.text, /pending/);
    assert.match(r.text, /Payment due: \$142\.50/);

    assert.equal(await stockOf('ACC-002'), before.kb - 1);
    assert.equal(await stockOf('ACC-003'), before.stand - 2);
    const cart = await one('SELECT COUNT(*)::int AS n FROM cart_items ci JOIN customers c USING (customer_id) WHERE c.email = $1', [email]);
    assert.equal(cart.n, 0, 'cart is emptied');
  });

  await t.test('cancelling an unpaid order restores stock', async () => {
    const kb = await stockOf('ACC-002');
    const r = await shopper.postFollow(`/orders/${orderId}/cancel`, {});
    assert.match(r.text, /Order cancelled/);
    assert.equal(await stockOf('ACC-002'), kb + 1);
    const again = await shopper.postFollow(`/orders/${orderId}/cancel`, {});
    assert.match(again.text, /Only unpaid orders can be cancelled/);
  });

  await t.test('order again, pay, and the payment matches the total', async () => {
    await shopper.post('/cart/add', { product_id: await productId('ACC-003'), quantity: '1' });
    await shopper.post('/cart/add', { product_id: await productId('BOK-002'), quantity: '2' });
    const addr = (await one('SELECT address_id FROM addresses a JOIN customers c USING (customer_id) WHERE c.email = $1', [email])).address_id;
    let r = await shopper.postFollow('/checkout', { address_id: addr });
    orderId = Number(r.location.split('/').pop());

    r = await shopper.postFollow(`/orders/${orderId}/pay`, { method: 'bitcoin' });
    assert.match(r.text, /choose a payment method/);
    r = await shopper.postFollow(`/orders/${orderId}/pay`, { method: 'card' });
    assert.match(r.text, /Payment received/);
    const pay = await one('SELECT p.amount, t.total, o.status FROM payments p JOIN order_totals t USING (order_id) JOIN orders o USING (order_id) WHERE order_id = $1', [orderId]);
    assert.equal(pay.status, 'paid');
    assert.equal(pay.amount, pay.total);
    assert.equal(pay.total, '79.25'); // 34.25 + 2 x 22.50
    r = await shopper.postFollow(`/orders/${orderId}/pay`, { method: 'card' });
    assert.match(r.text, /not awaiting payment/, 'cannot pay twice');
  });

  await t.test('reviews: only for products you bought', async () => {
    let r = await shopper.postFollow(`/products/${await productId('AUD-002')}/review`, { rating: '5', comment: 'never bought' });
    assert.match(r.text, /after you have bought it/);
    const bookId = await productId('BOK-002');
    r = await shopper.get(`/products/${bookId}`);
    assert.match(r.text, /Write a review/);
    r = await shopper.postFollow(`/products/${bookId}/review`, { rating: '4', comment: 'Good practice problems' });
    assert.match(r.text, /Thanks for your review/);
    assert.match(r.text, /Good practice problems/);
    r = await shopper.postFollow(`/products/${bookId}/review`, { rating: '9', comment: '' });
    assert.match(r.text, /rating from 1 to 5/);
  });

  await t.test('customers cannot see or use each other\'s data', async () => {
    const ava = new Browser(base);
    await ava.postFollow('/login', { email: 'ava.martinez@example.com' });
    assert.equal((await ava.get(`/orders/${orderId}`)).status, 404, 'someone else\'s order');
    assert.equal((await ava.post(`/orders/${orderId}/cancel`, {})).status, 404);
    await ava.post('/cart/add', { product_id: await productId('ACC-001'), quantity: '1' });
    const avasAddress = (await one("SELECT address_id FROM addresses a JOIN customers c USING (customer_id) WHERE c.email = 'noah.patel@example.com'")).address_id;
    const before = (await one('SELECT COUNT(*)::int AS n FROM orders')).n;
    const r = await ava.postFollow('/checkout', { address_id: avasAddress });
    assert.match(r.text, /one of your own saved addresses/);
    assert.equal((await one('SELECT COUNT(*)::int AS n FROM orders')).n, before, 'no order was created');
    await ava.post('/cart/remove', { product_id: await productId('ACC-001') });
  });

  await t.test('a checkout that exceeds stock changes nothing', async () => {
    // Sample data: Emma has 9 chef knives in her cart but only 5 exist.
    const emma = new Browser(base);
    await emma.postFollow('/login', { email: 'emma.j@example.com' });
    let r = await emma.get('/cart');
    assert.match(r.text, /Only 5 in stock/);
    const knives = await stockOf('KIT-002');
    const orders = (await one("SELECT COUNT(*)::int AS n FROM orders o JOIN customers c USING (customer_id) WHERE c.email = 'emma.j@example.com'")).n;
    const addr = (await one("SELECT address_id FROM addresses a JOIN customers c USING (customer_id) WHERE c.email = 'emma.j@example.com'")).address_id;
    r = await emma.postFollow('/checkout', { address_id: addr });
    assert.match(r.text, /sold out in that quantity/);
    assert.equal(await stockOf('KIT-002'), knives, 'stock untouched');
    assert.equal((await one("SELECT COUNT(*)::int AS n FROM orders o JOIN customers c USING (customer_id) WHERE c.email = 'emma.j@example.com'")).n, orders);
    assert.equal((await one("SELECT quantity FROM cart_items ci JOIN customers c USING (customer_id) WHERE c.email = 'emma.j@example.com'")).quantity, 9, 'cart intact');
  });

  await t.test('staff: sign in, ship, deliver, restock, change a price', async () => {
    assert.match((await staff.get('/admin')).location, /admin\/login/);
    let r = await staff.postFollow('/admin/login', { password: 'wrong' });
    assert.match(r.text, /Wrong password/);
    r = await staff.postFollow('/admin/login', { password: process.env.ADMIN_PASSWORD || 'admin' });
    assert.match(r.text, /Monthly sales/);
    assert.match(r.text, /Top products by revenue/);

    r = await staff.postFollow(`/admin/orders/${orderId}/ship`, { carrier: 'UPS' });
    assert.match(r.text, /shipped with UPS/);
    const ship = await one('SELECT tracking_no FROM shipments WHERE order_id = $1', [orderId]);
    assert.match(ship.tracking_no, /^TRK-\d+-[0-9A-F]{8}$/);
    r = await shopper.get(`/orders/${orderId}`);
    assert.match(r.text, new RegExp(ship.tracking_no), 'the customer sees the tracking number');

    r = await staff.postFollow(`/admin/orders/${orderId}/deliver`, {});
    assert.match(r.text, /marked as delivered/);
    assert.equal((await one('SELECT status FROM orders WHERE order_id = $1', [orderId])).status, 'delivered');
    r = await staff.postFollow(`/admin/orders/${orderId}/ship`, {});
    assert.match(r.text, /only paid orders can be shipped/);

    const kettle = await productId('KIT-004');
    const stock = await stockOf('KIT-004');
    r = await staff.postFollow(`/admin/products/${kettle}/restock`, { quantity: '5' });
    assert.equal(await stockOf('KIT-004'), stock + 5);

    const oldPaid = (await one('SELECT unit_price FROM order_items WHERE order_id = $1 AND product_id = $2', [orderId, await productId('BOK-002')])).unit_price;
    r = await staff.postFollow(`/admin/products/${await productId('BOK-002')}/price`, { unit_price: '25.00' });
    assert.match(r.text, /Past orders keep/);
    assert.equal((await one('SELECT unit_price FROM order_items WHERE order_id = $1 AND product_id = $2', [orderId, await productId('BOK-002')])).unit_price, oldPaid, 'old orders keep their price');
    await staff.post(`/admin/products/${await productId('BOK-002')}/price`, { unit_price: '22.50' });

    r = await staff.postFollow('/admin/products', { sku: `T-${Date.now() % 100000}`, name: 'Test Item', category_id: '3', supplier_id: '1', unit_price: '9.99', stock_qty: '3' });
    assert.match(r.text, /Test Item/);
  });

  await t.test('signed-out visitors cannot use staff actions', async () => {
    const anon = new Browser(base);
    const r = await anon.post(`/admin/products/1/restock`, { quantity: '100' });
    assert.equal(r.status, 302);
    assert.match(r.location, /admin\/login/);
  });
});
