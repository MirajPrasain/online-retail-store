const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { toInt, flash } = require('../lib/helpers');

const router = express.Router();
const STATUSES = ['pending', 'paid', 'shipped', 'delivered', 'cancelled'];
const CARRIERS = ['UPS', 'USPS', 'FedEx'];

// Demo staff access: one shared password from the environment (default "admin" on your own computer;
// on a live server it must be set, or staff sign-in is off).
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || (process.env.NODE_ENV === 'production' ? null : 'admin');

function same(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

function requireAdmin(req, res, next) {
  if (req.session.isAdmin) return next();
  res.redirect('/admin/login');
}

router.get('/login', (req, res) => {
  if (req.session.isAdmin) return res.redirect('/admin');
  res.render('admin/login', { title: 'Staff sign in' });
});

router.post('/login', (req, res) => {
  if (!ADMIN_PASSWORD || !same(req.body.password || '', ADMIN_PASSWORD)) {
    flash(req, 'error', 'Wrong password.');
    return res.redirect('/admin/login');
  }
  req.session.isAdmin = true;
  res.redirect('/admin');
});

router.post('/logout', (req, res) => {
  delete req.session.isAdmin;
  res.redirect('/');
});

router.use(requireAdmin);

// ---- Dashboard: the report's analysis queries --------------------------
router.get('/', async (req, res) => {
  const [kpi, monthly, top, unsold, low] = await Promise.all([
    db.query(
      `SELECT COALESCE(SUM(total) FILTER (WHERE status <> 'cancelled'), 0) AS revenue,
              COUNT(*) FILTER (WHERE status <> 'cancelled') AS orders,
              COUNT(*) FILTER (WHERE status = 'paid') AS to_ship,
              COUNT(*) FILTER (WHERE status = 'pending') AS unpaid
       FROM order_totals`
    ),
    db.query(
      `SELECT TO_CHAR(order_date, 'YYYY-MM') AS month, COUNT(*) AS orders, SUM(total) AS revenue
       FROM order_totals WHERE status <> 'cancelled' GROUP BY month ORDER BY month`
    ),
    db.query(
      `SELECT p.name, SUM(i.quantity) AS units, SUM(i.quantity * i.unit_price) AS revenue
       FROM order_items i JOIN orders o USING (order_id) JOIN products p USING (product_id)
       WHERE o.status <> 'cancelled' GROUP BY p.product_id ORDER BY revenue DESC LIMIT 5`
    ),
    db.query(
      `SELECT p.sku, p.name, p.stock_qty FROM products p
       WHERE NOT EXISTS (SELECT 1 FROM order_items i JOIN orders o USING (order_id)
                         WHERE i.product_id = p.product_id AND o.status <> 'cancelled')
       ORDER BY p.sku`
    ),
    db.query('SELECT product_id, sku, name, stock_qty FROM products WHERE stock_qty <= 10 ORDER BY stock_qty, name'),
  ]);
  const maxRevenue = Math.max(1, ...monthly.rows.map((m) => Number(m.revenue)));
  res.render('admin/dashboard', {
    title: 'Dashboard',
    kpi: kpi.rows[0],
    monthly: monthly.rows,
    maxRevenue,
    top: top.rows,
    unsold: unsold.rows,
    low: low.rows,
  });
});

// ---- Orders and fulfilment ---------------------------------------------
router.get('/orders', async (req, res) => {
  const status = STATUSES.includes(req.query.status) ? req.query.status : null;
  const { rows } = await db.query(
    `SELECT t.order_id, t.order_date, t.status, t.total, c.first_name, c.last_name, s.tracking_no, s.carrier
     FROM order_totals t
     JOIN customers c USING (customer_id)
     LEFT JOIN shipments s USING (order_id)
     WHERE ($1::text IS NULL OR t.status = $1)
     ORDER BY t.order_date DESC, t.order_id DESC`,
    [status]
  );
  res.render('admin/orders', { title: 'Orders', orders: rows, status, statuses: STATUSES, carriers: CARRIERS });
});

router.post('/orders/:id/ship', async (req, res) => {
  const id = toInt(req.params.id);
  const carrier = CARRIERS.includes(req.body.carrier) ? req.body.carrier : CARRIERS[0];
  try {
    const { rows } = await db.query('SELECT ship_order($1, $2) AS tracking', [id, carrier]);
    flash(req, 'success', `Order #${id} shipped with ${carrier}. Tracking ${rows[0].tracking}.`);
  } catch (e) {
    if (e.code === 'P0001') flash(req, 'error', e.message);
    else throw e;
  }
  res.redirect('/admin/orders');
});

router.post('/orders/:id/deliver', async (req, res) => {
  const id = toInt(req.params.id);
  try {
    await db.query('SELECT deliver_order($1)', [id]);
    flash(req, 'success', `Order #${id} marked as delivered.`);
  } catch (e) {
    if (e.code === 'P0001') flash(req, 'error', e.message);
    else throw e;
  }
  res.redirect('/admin/orders');
});

// ---- Inventory and prices ------------------------------------------------
router.get('/products', async (req, res) => {
  const [products, cats, sups] = await Promise.all([
    db.query(
      `SELECT p.product_id, p.sku, p.name, p.unit_price, p.stock_qty, c.name AS category, s.name AS supplier
       FROM products p JOIN categories c USING (category_id) JOIN suppliers s USING (supplier_id)
       ORDER BY p.sku`
    ),
    db.query('SELECT category_id, name FROM categories WHERE category_id NOT IN (SELECT parent_id FROM categories WHERE parent_id IS NOT NULL) ORDER BY name'),
    db.query('SELECT supplier_id, name FROM suppliers ORDER BY name'),
  ]);
  res.render('admin/products', { title: 'Products', products: products.rows, cats: cats.rows, sups: sups.rows });
});

router.post('/products/:id/restock', async (req, res) => {
  const id = toInt(req.params.id);
  const add = toInt(req.body.quantity);
  if (!id || !add) {
    flash(req, 'error', 'Enter a whole number of units to add.');
  } else {
    await db.query('UPDATE products SET stock_qty = stock_qty + $2 WHERE product_id = $1', [id, add]);
    flash(req, 'success', `Added ${add} units to stock.`);
  }
  res.redirect('/admin/products');
});

router.post('/products/:id/price', async (req, res) => {
  const id = toInt(req.params.id);
  const price = Number(req.body.unit_price);
  if (!id || !Number.isFinite(price) || price <= 0 || price > 99999999) {
    flash(req, 'error', 'Enter a price above zero.');
  } else {
    // Orders already placed keep the price they were bought at (order_items.unit_price).
    await db.query('UPDATE products SET unit_price = ROUND($2::numeric, 2) WHERE product_id = $1', [id, price]);
    flash(req, 'success', 'Price updated. Past orders keep the price they were bought at.');
  }
  res.redirect('/admin/products');
});

router.post('/products', async (req, res) => {
  const price = Number(req.body.unit_price);
  const stock = toInt(req.body.stock_qty);
  const name = String(req.body.name || '').trim().slice(0, 100);
  const sku = String(req.body.sku || '').trim().toUpperCase().slice(0, 20);
  const cat = toInt(req.body.category_id);
  const sup = toInt(req.body.supplier_id);
  if (!name || !sku || !cat || !sup || stock === null || !Number.isFinite(price) || price <= 0) {
    flash(req, 'error', 'Please fill in every field to add a product.');
    return res.redirect('/admin/products');
  }
  try {
    await db.query(
      'INSERT INTO products (sku, name, category_id, supplier_id, unit_price, stock_qty) VALUES ($1, $2, $3, $4, ROUND($5::numeric, 2), $6)',
      [sku, name, cat, sup, price, stock]
    );
    flash(req, 'success', `${name} added to the catalog.`);
  } catch (e) {
    if (e.code === '23505') flash(req, 'error', 'That SKU already exists.');
    else throw e;
  }
  res.redirect('/admin/products');
});

module.exports = router;
