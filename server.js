const path = require('path');
const express = require('express');
const session = require('express-session');
const db = require('./db');
const helpers = require('./lib/helpers');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Behind the host's HTTPS proxy, so cookies can be marked secure.
app.set('trust proxy', 1);

app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'dev-only-secret-change-me',
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 7 * 24 * 3600 * 1000 },
  })
);

// Per-request setup: who is signed in, cart size, one-time flash message.
app.use(async (req, res, next) => {
  Object.assign(res.locals, helpers, {
    user: null,
    cartCount: 0,
    isAdmin: Boolean(req.session.isAdmin),
    flash: req.session.flash || null,
    path: req.path,
  });
  delete req.session.flash;

  if (req.session.customerId) {
    const { rows } = await db.query(
      `SELECT c.customer_id, c.first_name, c.last_name, c.email,
              COALESCE((SELECT SUM(quantity) FROM cart_items WHERE customer_id = c.customer_id), 0) AS cart_count
       FROM customers c WHERE c.customer_id = $1`,
      [req.session.customerId]
    );
    if (rows[0]) {
      req.user = res.locals.user = rows[0];
      res.locals.cartCount = rows[0].cart_count;
    } else {
      delete req.session.customerId;
    }
  }
  next();
});

app.use(require('./routes/shop'));
app.use(require('./routes/account'));
app.use('/admin', require('./routes/admin'));

app.get('/health', async (req, res) => {
  await db.query('SELECT 1');
  res.json({ ok: true });
});

app.use((req, res) => {
  res.status(404).render('error', { title: 'Not found', message: 'That page does not exist.' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', {
    title: 'Something went wrong',
    message: 'Something went wrong on our side. Please try again.',
  });
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Online Retail app running at http://localhost:${port}`));
}

module.exports = app;
