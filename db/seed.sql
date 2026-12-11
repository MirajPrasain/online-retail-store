-- Fictional sample data

INSERT INTO customers (first_name, last_name, email, phone, created_at) VALUES
 ('Ava',    'Martinez', 'ava.martinez@example.com', '973-555-0101', '2026-08-02'),
 ('Liam',   'Chen',     'liam.chen@example.com',    '973-555-0102', '2026-08-15'),
 ('Noah',   'Patel',    'noah.patel@example.com',   '201-555-0103', '2026-09-01'),
 ('Emma',   'Johnson',  'emma.j@example.com',       '201-555-0104', '2026-09-12'),
 ('Sofia',  'Rossi',    'sofia.rossi@example.com',  NULL,           '2026-10-05'),
 ('Marcus', 'Lee',      'marcus.lee@example.com',   '862-555-0106', '2026-10-20');

INSERT INTO addresses (customer_id, street, city, state, postal_code) VALUES
 (1, '12 Maple Ave',  'Caldwell',   'NJ', '07006'),
 (2, '48 Park St',    'Montclair',  'NJ', '07042'),
 (3, '7 River Rd',    'Hoboken',    'NJ', '07030'),
 (4, '301 Grove St',  'Newark',     'NJ', '07102'),
 (5, '19 Elm Ct',     'Verona',     'NJ', '07044'),
 (6, '5 Summit Pl',   'Livingston', 'NJ', '07039');

INSERT INTO categories (name, parent_id) VALUES
 ('Electronics', NULL),
 ('Audio',       1),
 ('Accessories', 1),
 ('Home',        NULL),
 ('Kitchen',     4),
 ('Books',       NULL);

INSERT INTO suppliers (name, contact_email) VALUES
 ('Northwind Tech',  'sales@northwind.example.com'),
 ('HomeCraft Goods', 'orders@homecraft.example.com'),
 ('PageTurner Dist', 'supply@pageturner.example.com');

INSERT INTO products (sku, name, category_id, supplier_id, unit_price, stock_qty) VALUES
 ('AUD-001', 'Wireless Headphones',  2, 1, 89.99, 40),
 ('AUD-002', 'Bluetooth Speaker',    2, 1, 45.50, 25),
 ('ACC-001', 'USB-C Charger 65W',    3, 1, 29.99, 120),
 ('ACC-002', 'Mechanical Keyboard',  3, 1, 74.00, 8),
 ('ACC-003', 'Laptop Stand',         3, 1, 34.25, 60),
 ('KIT-001', 'Pour-Over Coffee Set', 5, 2, 39.95, 18),
 ('KIT-002', 'Chef Knife 8in',       5, 2, 54.00, 5),
 ('KIT-003', 'Cast Iron Skillet',    5, 2, 32.50, 30),
 ('BOK-001', 'Database Design Primer',   6, 3, 48.00, 50),
 ('BOK-002', 'SQL Practice Workbook',    6, 3, 22.50, 75),
 ('KIT-004', 'Electric Kettle',          5, 2, 42.00, 22);

INSERT INTO orders (customer_id, address_id, order_date, status) VALUES
 (1, 1, '2026-09-03', 'delivered'),
 (2, 2, '2026-09-18', 'delivered'),
 (3, 3, '2026-10-02', 'delivered'),
 (1, 1, '2026-10-14', 'delivered'),
 (4, 4, '2026-10-27', 'cancelled'),
 (5, 5, '2026-11-06', 'delivered'),
 (2, 2, '2026-11-21', 'shipped'),
 (6, 6, '2026-12-01', 'paid');

INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES
 (1, 1, 1, 89.99), (1, 3, 2, 29.99),
 (2, 4, 1, 74.00), (2, 5, 1, 34.25),
 (3, 9, 1, 48.00), (3, 10, 1, 22.50),
 (4, 6, 1, 39.95), (4, 8, 1, 32.50),
 (5, 2, 1, 45.50),
 (6, 1, 1, 89.99), (6, 7, 1, 54.00),
 (7, 3, 1, 29.99), (7, 2, 2, 45.50),
 (8, 9, 2, 48.00), (8, 5, 1, 34.25);

INSERT INTO payments (order_id, amount, method, paid_at) VALUES
 (1, 149.97, 'card',     '2026-09-03'),
 (2, 108.25, 'paypal',   '2026-09-18'),
 (3,  70.50, 'card',     '2026-10-02'),
 (4,  72.45, 'giftcard', '2026-10-14'),
 (6, 143.99, 'card',     '2026-11-06'),
 (7, 120.99, 'paypal',   '2026-11-21'),
 (8, 130.25, 'card',     '2026-12-01');

INSERT INTO shipments (order_id, carrier, tracking_no, shipped_at, delivered_at) VALUES
 (1, 'UPS',   '1Z-DEMO-0001', '2026-09-04', '2026-09-07'),
 (2, 'USPS',  '9400-DEMO-02', '2026-09-19', '2026-09-23'),
 (3, 'FedEx', 'FX-DEMO-0003', '2026-10-03', '2026-10-06'),
 (4, 'UPS',   '1Z-DEMO-0004', '2026-10-15', '2026-10-17'),
 (6, 'UPS',   '1Z-DEMO-0006', '2026-11-07', '2026-11-10'),
 (7, 'USPS',  '9400-DEMO-07', '2026-11-23', NULL);

INSERT INTO reviews (customer_id, product_id, rating, comment, reviewed_at) VALUES
 (1, 1, 5, 'Great sound and battery life',   '2026-09-10'),
 (5, 1, 4, 'Comfortable, a bit pricey',      '2026-11-15'),
 (1, 3, 4, 'Charges my laptop quickly',      '2026-09-11'),
 (2, 4, 5, 'Excellent key feel',             '2026-09-30'),
 (3, 9, 4, 'Clear explanations',             '2026-10-12'),
 (5, 7, 3, 'Needed sharpening on arrival',   '2026-11-16');

INSERT INTO cart_items (customer_id, product_id, quantity) VALUES
 (3, 4, 1), (3, 5, 2),
 (4, 7, 9),
 (6, 10, 1);
