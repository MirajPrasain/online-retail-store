-- Online Retail Application Database (PostgreSQL)

CREATE TABLE customers (
    customer_id  INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    first_name   VARCHAR(50)  NOT NULL,
    last_name    VARCHAR(50)  NOT NULL,
    email        VARCHAR(100) NOT NULL UNIQUE,
    phone        VARCHAR(20),
    created_at   DATE         NOT NULL DEFAULT CURRENT_DATE
);

CREATE TABLE addresses (
    address_id   INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id  INT          NOT NULL REFERENCES customers,
    street       VARCHAR(100) NOT NULL,
    city         VARCHAR(50)  NOT NULL,
    state        CHAR(2)      NOT NULL,
    postal_code  VARCHAR(10)  NOT NULL,
    UNIQUE (address_id, customer_id)
);

CREATE TABLE categories (
    category_id  INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name         VARCHAR(50) NOT NULL UNIQUE,
    parent_id    INT REFERENCES categories
);

CREATE TABLE suppliers (
    supplier_id    INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name           VARCHAR(100) NOT NULL UNIQUE,
    contact_email  VARCHAR(100) NOT NULL
);

CREATE TABLE products (
    product_id   INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku          VARCHAR(20)   NOT NULL UNIQUE,
    name         VARCHAR(100)  NOT NULL,
    category_id  INT           NOT NULL REFERENCES categories,
    supplier_id  INT           NOT NULL REFERENCES suppliers,
    unit_price   NUMERIC(10,2) NOT NULL CHECK (unit_price > 0),
    stock_qty    INT           NOT NULL DEFAULT 0 CHECK (stock_qty >= 0)
);

CREATE TABLE cart_items (
    customer_id  INT NOT NULL REFERENCES customers ON DELETE CASCADE,
    product_id   INT NOT NULL REFERENCES products,
    quantity     INT NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (customer_id, product_id)
);

CREATE TABLE orders (
    order_id     INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id  INT         NOT NULL REFERENCES customers,
    address_id   INT         NOT NULL,
    order_date   DATE        NOT NULL DEFAULT CURRENT_DATE,
    status       VARCHAR(10) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','paid','shipped','delivered','cancelled')),
    -- an order can only ship to an address owned by the same customer
    FOREIGN KEY (address_id, customer_id)
        REFERENCES addresses (address_id, customer_id)
);

CREATE TABLE order_items (
    order_id    INT           NOT NULL REFERENCES orders ON DELETE CASCADE,
    product_id  INT           NOT NULL REFERENCES products,
    quantity    INT           NOT NULL CHECK (quantity > 0),
    unit_price  NUMERIC(10,2) NOT NULL CHECK (unit_price > 0),
    PRIMARY KEY (order_id, product_id)
);

CREATE TABLE payments (
    payment_id  INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id    INT           NOT NULL REFERENCES orders,
    amount      NUMERIC(10,2) NOT NULL CHECK (amount > 0),
    method      VARCHAR(10)   NOT NULL CHECK (method IN ('card','paypal','giftcard')),
    paid_at     DATE          NOT NULL DEFAULT CURRENT_DATE
);

CREATE TABLE shipments (
    shipment_id   INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id      INT         NOT NULL UNIQUE REFERENCES orders,
    carrier       VARCHAR(30) NOT NULL,
    tracking_no   VARCHAR(40) NOT NULL UNIQUE,
    shipped_at    DATE        NOT NULL,
    delivered_at  DATE CHECK (delivered_at >= shipped_at)
);

CREATE TABLE reviews (
    customer_id  INT      NOT NULL REFERENCES customers,
    product_id   INT      NOT NULL REFERENCES products,
    rating       SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment      TEXT,
    reviewed_at  DATE     NOT NULL DEFAULT CURRENT_DATE,
    PRIMARY KEY (customer_id, product_id)
);

CREATE INDEX idx_products_category ON products (category_id);
CREATE INDEX idx_orders_customer   ON orders (customer_id);
CREATE INDEX idx_items_product     ON order_items (product_id);

-- Order totals are derived, never stored
CREATE VIEW order_totals AS
SELECT o.order_id, o.customer_id, o.order_date, o.status,
       SUM(i.quantity * i.unit_price) AS total
FROM orders o
JOIN order_items i USING (order_id)
GROUP BY o.order_id;

-- Checkout: turn a customer's cart into an order, all or nothing
CREATE FUNCTION place_order(p_customer INT, p_address INT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_order INT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM cart_items WHERE customer_id = p_customer) THEN
        RAISE EXCEPTION 'cart is empty';
    END IF;

    INSERT INTO orders (customer_id, address_id)
    VALUES (p_customer, p_address)
    RETURNING order_id INTO v_order;

    INSERT INTO order_items (order_id, product_id, quantity, unit_price)
    SELECT v_order, c.product_id, c.quantity, p.unit_price
    FROM cart_items c
    JOIN products p USING (product_id)
    WHERE c.customer_id = p_customer;

    -- the CHECK on stock_qty aborts the whole order if stock is short
    UPDATE products p
    SET stock_qty = p.stock_qty - c.quantity
    FROM cart_items c
    WHERE c.product_id = p.product_id AND c.customer_id = p_customer;

    DELETE FROM cart_items WHERE customer_id = p_customer;

    RETURN v_order;
END;
$$;
