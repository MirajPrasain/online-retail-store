const express = require('express');
const db = require('../db');
const { toInt, safeNext, flash } = require('../lib/helpers');
const { requireLogin } = require('./shop');

const router = express.Router();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---- Sign in / register ----------------------------------------------
// Demo sign-in: the customers table has no password column (the report leaves
// credentials to a separate authentication service), so an email is enough here.
router.get('/login', async (req, res) => {
  if (req.user) return res.redirect('/');
  const demo = await db.query('SELECT first_name, last_name, email FROM customers ORDER BY customer_id LIMIT 6');
  res.render('login', { title: 'Sign in', demo: demo.rows, next: safeNext(req.query.next) });
});

router.post('/login', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const { rows } = await db.query('SELECT customer_id, first_name FROM customers WHERE LOWER(email) = $1', [email]);
  if (!rows[0]) {
    flash(req, 'error', 'We could not find an account with that email.');
    return res.redirect('/login');
  }
  req.session.regenerate((err) => {
    if (err) throw err;
    req.session.customerId = rows[0].customer_id;
    flash(req, 'success', `Welcome back, ${rows[0].first_name}.`);
    res.redirect(safeNext(req.body.next));
  });
});

router.get('/register', (req, res) => {
  if (req.user) return res.redirect('/');
  res.render('register', { title: 'Create account', form: {} });
});

router.post('/register', async (req, res) => {
  const form = {
    first_name: String(req.body.first_name || '').trim().slice(0, 50),
    last_name: String(req.body.last_name || '').trim().slice(0, 50),
    email: String(req.body.email || '').trim().toLowerCase().slice(0, 100),
    phone: String(req.body.phone || '').trim().slice(0, 20),
  };
  const fail = (message) => {
    res.status(400).render('register', { title: 'Create account', form, flash: { type: 'error', message } });
  };
  if (!form.first_name || !form.last_name) return fail('Please enter your first and last name.');
  if (!EMAIL.test(form.email)) return fail('Please enter a valid email address.');
  try {
    const { rows } = await db.query(
      `INSERT INTO customers (first_name, last_name, email, phone) VALUES ($1, $2, $3, NULLIF($4, ''))
       RETURNING customer_id`,
      [form.first_name, form.last_name, form.email, form.phone]
    );
    req.session.regenerate((err) => {
      if (err) throw err;
      req.session.customerId = rows[0].customer_id;
      flash(req, 'success', 'Your account is ready.');
      res.redirect('/');
    });
  } catch (e) {
    if (e.code === '23505') return fail('That email is already registered. Try signing in instead.');
    throw e;
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

// ---- Account and addresses --------------------------------------------
router.get('/account', requireLogin, async (req, res) => {
  const [addresses, summary] = await Promise.all([
    db.query('SELECT * FROM addresses WHERE customer_id = $1 ORDER BY address_id', [req.user.customer_id]),
    db.query(
      `SELECT COUNT(*) AS orders, COALESCE(SUM(total) FILTER (WHERE status <> 'cancelled'), 0) AS spent
       FROM order_totals WHERE customer_id = $1`,
      [req.user.customer_id]
    ),
  ]);
  res.render('account', { title: 'Your account', addresses: addresses.rows, summary: summary.rows[0] });
});

router.post('/account/addresses', requireLogin, async (req, res) => {
  const a = {
    street: String(req.body.street || '').trim().slice(0, 100),
    city: String(req.body.city || '').trim().slice(0, 50),
    state: String(req.body.state || '').trim().toUpperCase(),
    postal_code: String(req.body.postal_code || '').trim().slice(0, 10),
  };
  const back = req.body.return === 'checkout' ? '/checkout' : '/account';
  if (!a.street || !a.city || !/^[A-Z]{2}$/.test(a.state) || !a.postal_code) {
    flash(req, 'error', 'Please fill in every address field. The state is two letters, such as NJ.');
    return res.redirect(back);
  }
  await db.query('INSERT INTO addresses (customer_id, street, city, state, postal_code) VALUES ($1, $2, $3, $4, $5)', [
    req.user.customer_id,
    a.street,
    a.city,
    a.state,
    a.postal_code,
  ]);
  flash(req, 'success', 'Address saved.');
  res.redirect(back);
});

// ---- Checkout ---------------------------------------------------------
router.get('/checkout', requireLogin, async (req, res) => {
  const [cart, addresses] = await Promise.all([
    db.query(
      `SELECT p.name, p.unit_price, p.stock_qty, c.quantity, c.quantity * p.unit_price AS line_total,
              SUM(c.quantity * p.unit_price) OVER () AS subtotal
       FROM cart_items c JOIN products p USING (product_id)
       WHERE c.customer_id = $1 ORDER BY p.name`,
      [req.user.customer_id]
    ),
    db.query('SELECT * FROM addresses WHERE customer_id = $1 ORDER BY address_id', [req.user.customer_id]),
  ]);
  if (!cart.rows.length) {
    flash(req, 'info', 'Your cart is empty.');
    return res.redirect('/cart');
  }
  if (cart.rows.some((l) => l.quantity > l.stock_qty)) {
    flash(req, 'error', 'Some items in your cart are no longer available in that quantity. Please adjust them.');
    return res.redirect('/cart');
  }
  res.render('checkout', {
    title: 'Checkout',
    lines: cart.rows,
    subtotal: cart.rows[0].subtotal,
    addresses: addresses.rows,
  });
});

// place_order() creates the order, copies the cart prices, takes stock and empties the cart
// in one transaction. If anything fails, nothing changes.
router.post('/checkout', requireLogin, async (req, res) => {
  const addressId = toInt(req.body.address_id);
  if (!addressId) {
    flash(req, 'error', 'Please choose a delivery address.');
    return res.redirect('/checkout');
  }
  try {
    const { rows } = await db.query('SELECT place_order($1, $2) AS order_id', [req.user.customer_id, addressId]);
    flash(req, 'success', 'Order placed. Choose a payment method to finish.');
    res.redirect(`/orders/${rows[0].order_id}`);
  } catch (e) {
    if (e.constraint === 'products_stock_qty_check') {
      flash(req, 'error', 'Sorry, one of the items just sold out in that quantity. Nothing was ordered. Please adjust your cart.');
      return res.redirect('/cart');
    }
    if (e.constraint === 'orders_address_id_customer_id_fkey') {
      flash(req, 'error', 'Please choose one of your own saved addresses.');
      return res.redirect('/checkout');
    }
    if (e.code === 'P0001') {
      flash(req, 'error', 'Your cart is empty.');
      return res.redirect('/cart');
    }
    throw e;
  }
});

// ---- Orders -----------------------------------------------------------
router.get('/orders', requireLogin, async (req, res) => {
  const { rows } = await db.query(
    `SELECT t.order_id, t.order_date, t.status, t.total,
            (SELECT SUM(quantity) FROM order_items WHERE order_id = t.order_id) AS items
     FROM order_totals t WHERE t.customer_id = $1 ORDER BY t.order_date DESC, t.order_id DESC`,
    [req.user.customer_id]
  );
  res.render('orders', { title: 'Your orders', orders: rows });
});

async function loadOrder(req, res) {
  const id = toInt(req.params.id);
  if (!id) return null;
  const head = await db.query(
    `SELECT o.order_id, o.order_date, o.status, t.total, a.street, a.city, a.state, a.postal_code
     FROM orders o
     JOIN order_totals t USING (order_id)
     JOIN addresses a ON a.address_id = o.address_id
     WHERE o.order_id = $1 AND o.customer_id = $2`,
    [id, req.user.customer_id]
  );
  return head.rows[0] || null;
}

router.get('/orders/:id', requireLogin, async (req, res) => {
  const order = await loadOrder(req, res);
  if (!order) return res.status(404).render('error', { title: 'Not found', message: 'We could not find that order.' });
  const [items, payments, shipment] = await Promise.all([
    db.query(
      `SELECT p.product_id, p.sku, p.name, i.quantity, i.unit_price, i.quantity * i.unit_price AS line_total
       FROM order_items i JOIN products p USING (product_id) WHERE i.order_id = $1 ORDER BY p.name`,
      [order.order_id]
    ),
    db.query('SELECT amount, method, paid_at FROM payments WHERE order_id = $1 ORDER BY payment_id', [order.order_id]),
    db.query('SELECT carrier, tracking_no, shipped_at, delivered_at FROM shipments WHERE order_id = $1', [order.order_id]),
  ]);
  res.render('order', {
    title: `Order #${order.order_id}`,
    order,
    items: items.rows,
    payments: payments.rows,
    shipment: shipment.rows[0] || null,
  });
});

// Payment is simulated: no card details are collected or stored, only the method and amount.
router.post('/orders/:id/pay', requireLogin, async (req, res) => {
  const order = await loadOrder(req, res);
  if (!order) return res.status(404).render('error', { title: 'Not found', message: 'We could not find that order.' });
  const method = String(req.body.method || '');
  try {
    await db.query('SELECT pay_order($1, $2)', [order.order_id, method]);
    flash(req, 'success', 'Payment received. Thank you.');
  } catch (e) {
    if (e.constraint === 'payments_method_check') flash(req, 'error', 'Please choose a payment method.');
    else if (e.code === 'P0001') flash(req, 'error', 'This order is not awaiting payment.');
    else throw e;
  }
  res.redirect(`/orders/${order.order_id}`);
});

router.post('/orders/:id/cancel', requireLogin, async (req, res) => {
  const order = await loadOrder(req, res);
  if (!order) return res.status(404).render('error', { title: 'Not found', message: 'We could not find that order.' });
  try {
    await db.query('SELECT cancel_order($1)', [order.order_id]);
    flash(req, 'success', 'Order cancelled. The items went back into stock.');
  } catch (e) {
    if (e.code === 'P0001') flash(req, 'error', 'Only unpaid orders can be cancelled.');
    else throw e;
  }
  res.redirect(`/orders/${order.order_id}`);
});

module.exports = router;
