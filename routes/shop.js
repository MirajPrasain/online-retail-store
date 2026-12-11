const express = require('express');
const db = require('../db');
const { toInt, flash } = require('../lib/helpers');

const router = express.Router();

function requireLogin(req, res, next) {
  if (req.user) return next();
  flash(req, 'info', 'Please sign in first.');
  res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));
}

const SORTS = {
  name: 'p.name',
  price_asc: 'p.unit_price ASC, p.name',
  price_desc: 'p.unit_price DESC, p.name',
  rating: 'avg_rating DESC NULLS LAST, p.name',
};

// ---- Catalog ----------------------------------------------------------
router.get('/', async (req, res) => {
  const category = toInt(req.query.category);
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  const sort = SORTS[req.query.sort] ? req.query.sort : 'name';

  const [products, cats] = await Promise.all([
    db.query(
      `SELECT p.product_id, p.sku, p.name, p.unit_price, p.stock_qty, c.name AS category,
              ROUND(AVG(r.rating), 1) AS avg_rating, COUNT(r.rating) AS review_count
       FROM products p
       JOIN categories c USING (category_id)
       LEFT JOIN reviews r USING (product_id)
       WHERE ($1::int IS NULL OR p.category_id = $1 OR c.parent_id = $1)
         AND ($2 = '' OR p.name ILIKE '%' || $2 || '%' OR p.sku ILIKE '%' || $2 || '%')
       GROUP BY p.product_id, c.name
       ORDER BY ${SORTS[sort]}`,
      [category, q]
    ),
    db.query(
      `SELECT c.category_id, c.name, c.parent_id,
              (SELECT COUNT(*) FROM products p WHERE p.category_id = c.category_id) AS direct_count
       FROM categories c ORDER BY c.name`
    ),
  ]);

  const tops = cats.rows.filter((c) => !c.parent_id).map((c) => {
    const children = cats.rows.filter((k) => k.parent_id === c.category_id);
    const total = c.direct_count + children.reduce((s, k) => s + k.direct_count, 0);
    return { ...c, children, total };
  });

  res.render('catalog', {
    title: 'Shop',
    products: products.rows,
    tops,
    selected: category,
    q,
    sort,
  });
});

// ---- Product page -----------------------------------------------------
router.get('/products/:id', async (req, res) => {
  const id = toInt(req.params.id);
  const { rows } = id
    ? await db.query(
        `SELECT p.*, c.name AS category, s.name AS supplier,
                ROUND(AVG(r.rating), 1) AS avg_rating, COUNT(r.rating) AS review_count
         FROM products p
         JOIN categories c USING (category_id)
         JOIN suppliers s USING (supplier_id)
         LEFT JOIN reviews r USING (product_id)
         WHERE p.product_id = $1
         GROUP BY p.product_id, c.name, s.name`,
        [id]
      )
    : { rows: [] };
  if (!rows[0]) return res.status(404).render('error', { title: 'Not found', message: 'We could not find that product.' });

  const reviews = await db.query(
    `SELECT r.rating, r.comment, r.reviewed_at, c.first_name, LEFT(c.last_name, 1) AS last_initial
     FROM reviews r JOIN customers c USING (customer_id)
     WHERE r.product_id = $1 ORDER BY r.reviewed_at DESC, c.first_name`,
    [id]
  );

  let canReview = false;
  let myReview = null;
  if (req.user) {
    const bought = await db.query(
      `SELECT 1 FROM order_items i JOIN orders o USING (order_id)
       WHERE o.customer_id = $1 AND i.product_id = $2 AND o.status IN ('paid','shipped','delivered') LIMIT 1`,
      [req.user.customer_id, id]
    );
    canReview = bought.rowCount > 0;
    const mine = await db.query('SELECT rating, comment FROM reviews WHERE customer_id = $1 AND product_id = $2', [
      req.user.customer_id,
      id,
    ]);
    myReview = mine.rows[0] || null;
  }

  res.render('product', { title: rows[0].name, p: rows[0], reviews: reviews.rows, canReview, myReview });
});

router.post('/products/:id/review', requireLogin, async (req, res) => {
  const id = toInt(req.params.id);
  const rating = toInt(req.body.rating);
  const comment = String(req.body.comment || '').trim().slice(0, 1000) || null;
  if (!id || !rating || rating < 1 || rating > 5) {
    flash(req, 'error', 'Please choose a rating from 1 to 5.');
    return res.redirect(`/products/${id || ''}`);
  }
  // Only customers with a paid, shipped or delivered order containing the product may review it.
  const bought = await db.query(
    `SELECT 1 FROM order_items i JOIN orders o USING (order_id)
     WHERE o.customer_id = $1 AND i.product_id = $2 AND o.status IN ('paid','shipped','delivered') LIMIT 1`,
    [req.user.customer_id, id]
  );
  if (!bought.rowCount) {
    flash(req, 'error', 'You can review a product after you have bought it.');
    return res.redirect(`/products/${id}`);
  }
  await db.query(
    `INSERT INTO reviews (customer_id, product_id, rating, comment)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (customer_id, product_id)
     DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, reviewed_at = CURRENT_DATE`,
    [req.user.customer_id, id, rating, comment]
  );
  flash(req, 'success', 'Thanks for your review.');
  res.redirect(`/products/${id}`);
});

// ---- Cart -------------------------------------------------------------
router.get('/cart', requireLogin, async (req, res) => {
  const { rows } = await db.query(
    `SELECT p.product_id, p.sku, p.name, p.unit_price, p.stock_qty, c.quantity,
            c.quantity * p.unit_price AS line_total,
            SUM(c.quantity * p.unit_price) OVER () AS subtotal
     FROM cart_items c JOIN products p USING (product_id)
     WHERE c.customer_id = $1 ORDER BY p.name`,
    [req.user.customer_id]
  );
  res.render('cart', {
    title: 'Your cart',
    lines: rows,
    subtotal: rows[0] ? rows[0].subtotal : '0',
    problem: rows.some((l) => l.quantity > l.stock_qty),
  });
});

router.post('/cart/add', requireLogin, async (req, res) => {
  const id = toInt(req.body.product_id);
  const qty = toInt(req.body.quantity) || 1;
  const back = id ? `/products/${id}` : '/';
  const { rows } = id ? await db.query('SELECT name, stock_qty FROM products WHERE product_id = $1', [id]) : { rows: [] };
  if (!rows[0]) {
    flash(req, 'error', 'That product does not exist.');
    return res.redirect('/');
  }
  if (rows[0].stock_qty === 0) {
    flash(req, 'error', `${rows[0].name} is out of stock.`);
    return res.redirect(back);
  }
  const have = await db.query('SELECT quantity FROM cart_items WHERE customer_id = $1 AND product_id = $2', [
    req.user.customer_id,
    id,
  ]);
  const wanted = (have.rows[0] ? have.rows[0].quantity : 0) + qty;
  const final = Math.min(wanted, rows[0].stock_qty);
  await db.query(
    `INSERT INTO cart_items (customer_id, product_id, quantity) VALUES ($1, $2, $3)
     ON CONFLICT (customer_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
    [req.user.customer_id, id, final]
  );
  flash(
    req,
    final < wanted ? 'info' : 'success',
    final < wanted
      ? `Only ${rows[0].stock_qty} of ${rows[0].name} in stock, so your cart now holds ${final}.`
      : `Added ${rows[0].name} to your cart.`
  );
  res.redirect(req.body.next === 'cart' ? '/cart' : back);
});

router.post('/cart/update', requireLogin, async (req, res) => {
  const id = toInt(req.body.product_id);
  const qty = toInt(req.body.quantity);
  if (!id || qty === null) return res.redirect('/cart');
  if (qty === 0) {
    await db.query('DELETE FROM cart_items WHERE customer_id = $1 AND product_id = $2', [req.user.customer_id, id]);
  } else {
    await db.query('UPDATE cart_items SET quantity = $3 WHERE customer_id = $1 AND product_id = $2', [
      req.user.customer_id,
      id,
      qty,
    ]);
  }
  res.redirect('/cart');
});

router.post('/cart/remove', requireLogin, async (req, res) => {
  const id = toInt(req.body.product_id);
  if (id) await db.query('DELETE FROM cart_items WHERE customer_id = $1 AND product_id = $2', [req.user.customer_id, id]);
  res.redirect('/cart');
});

module.exports = router;
module.exports.requireLogin = requireLogin;
