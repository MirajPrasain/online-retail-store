# Online Retail App

A working online store built on the PostgreSQL database from the *Online Retail Application Database* report (CS260). The tables, constraints, view and `place_order()` function are the report's own; the app is a thin web layer on top, so the database does the important work (stock rules, price history, all-or-nothing checkout).

## Run it

You need Node 20+ and PostgreSQL 14+ (the `initdb`, `pg_ctl` and `psql` commands on your PATH).

```bash
npm install
npm run db:start      # creates a private database in ./.pgdata and loads the sample data
npm start             # http://localhost:3000
```

Stop the database with `npm run db:stop`. Wipe it back to the sample data with `npm run db:reset`.

Already have your own PostgreSQL? Create a database, run `db/schema.sql`, `db/seed.sql` and `db/functions.sql` in it, then start the app with `DATABASE_URL=postgres://user:pass@host/dbname npm start`.

## Put it online (Render)

`render.yaml` describes the web service and a free PostgreSQL database. In Render choose New > Blueprint, pick this repository, type a staff password and click Apply. The first start creates the tables and loads the sample data.

Free plan limits: the site sleeps after 15 minutes without visitors (about a minute to wake), and the database expires 30 days after it is created.

## Try it

- **Shop:** open the site and sign in with a demo customer on the sign-in page (Ava, Liam, Noah, Emma, Sofia, Marcus), or create an account.
- **Staff area:** `/admin`, password `admin` (set `ADMIN_PASSWORD` to change it).
- **Checkout failure demo:** sign in as Emma. Her cart holds 9 chef knives but only 5 exist, so the cart warns her and checkout is refused. If it were forced, the database rejects it and nothing changes.

## What it does

| Area | Features | Report concept it shows |
|---|---|---|
| Catalog | Browse, search, filter by category (parents include their subcategories), sort, ratings | Joins, self-referencing categories, aggregates |
| Cart | Add, change, remove; capped at stock | Composite primary key `cart_items(customer, product)` |
| Checkout | Pick a saved address, place the order | `place_order()` transaction, composite foreign key (only your own addresses) |
| Orders | History, details, pay, cancel while unpaid, tracking | `order_totals` view, price copied into `order_items`, payments, shipments |
| Reviews | One per product, only after buying | Composite key `reviews(customer, product)` |
| Staff | Sales dashboard, ship and deliver orders, restock, change prices, add products | The report's analysis queries; old orders keep their old price |

`db/functions.sql` adds four small functions (`pay_order`, `cancel_order`, `ship_order`, `deliver_order`). They add behavior only; no table changes. Cancelling an order restores its stock, which was a recommendation in the report.

## Project layout

```
server.js            app setup, sessions, per-request user and cart count
routes/              shop.js (catalog, cart, reviews), account.js (sign in, checkout, orders), admin.js
views/               EJS pages
db/                  schema.sql, seed.sql (from the report), functions.sql (store operations)
scripts/db.sh        local database start, stop, reset
test/smoke.test.js   end-to-end test of every flow against the real database
```

## Test it

```bash
npm run db:start
npm test
```

The test signs up its own customer and walks the whole store: browse, cart, checkout, cancel, pay, review, ship, deliver, plus the failure cases (out of stock, other people's orders and addresses, staff-only pages). It uses up a little stock; `npm run db:reset` restores the sample data.

## Known limits (it is a course project)

- **Sign-in is email only.** The report's `customers` table has no password column and leaves credentials to a separate service, so this demo does not check passwords. A real store needs real authentication before going live.
- **Payments are simulated.** No card details are collected; only the method and amount are stored.
- **Cancelling is for unpaid orders only.** Refunds for paid orders are not modeled.
- Sessions are kept in memory, so signing in resets when the server restarts. Use a session store such as Postgres or Redis for production.
- The staff area uses one shared password, which is fine for a demo only.
- Queries use bound parameters, pages escape all output, and cookies are `httpOnly` and `sameSite=lax`. Add CSRF tokens, HTTPS and rate limiting before real use.
