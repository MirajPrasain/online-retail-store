-- Store operations added on top of the report's schema.
-- No tables change. place_order() is already defined in schema.sql.
-- Each function runs as one transaction: any error undoes every step.

-- Pay for a pending order. Records a payment for the full total.
CREATE FUNCTION pay_order(p_order INT, p_method VARCHAR)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_status VARCHAR;
    v_total  NUMERIC(10,2);
BEGIN
    SELECT status INTO v_status FROM orders WHERE order_id = p_order FOR UPDATE;
    IF v_status IS NULL THEN
        RAISE EXCEPTION 'order not found';
    ELSIF v_status <> 'pending' THEN
        RAISE EXCEPTION 'order is not awaiting payment';
    END IF;

    SELECT total INTO v_total FROM order_totals WHERE order_id = p_order;
    INSERT INTO payments (order_id, amount, method) VALUES (p_order, v_total, p_method);
    UPDATE orders SET status = 'paid' WHERE order_id = p_order;
END;
$$;

-- Cancel an unpaid order and put its items back in stock.
CREATE FUNCTION cancel_order(p_order INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_status VARCHAR;
BEGIN
    SELECT status INTO v_status FROM orders WHERE order_id = p_order FOR UPDATE;
    IF v_status IS NULL THEN
        RAISE EXCEPTION 'order not found';
    ELSIF v_status <> 'pending' THEN
        RAISE EXCEPTION 'only unpaid orders can be cancelled';
    END IF;

    UPDATE products p
    SET stock_qty = p.stock_qty + i.quantity
    FROM order_items i
    WHERE i.order_id = p_order AND i.product_id = p.product_id;

    UPDATE orders SET status = 'cancelled' WHERE order_id = p_order;
END;
$$;

-- Ship a paid order: create the shipment and move the order to 'shipped'.
CREATE FUNCTION ship_order(p_order INT, p_carrier VARCHAR)
RETURNS VARCHAR LANGUAGE plpgsql AS $$
DECLARE
    v_status   VARCHAR;
    v_tracking VARCHAR;
BEGIN
    SELECT status INTO v_status FROM orders WHERE order_id = p_order FOR UPDATE;
    IF v_status IS NULL THEN
        RAISE EXCEPTION 'order not found';
    ELSIF v_status <> 'paid' THEN
        RAISE EXCEPTION 'only paid orders can be shipped';
    END IF;

    v_tracking := 'TRK-' || p_order || '-' || UPPER(SUBSTR(MD5(RANDOM()::TEXT), 1, 8));
    INSERT INTO shipments (order_id, carrier, tracking_no, shipped_at)
    VALUES (p_order, p_carrier, v_tracking, CURRENT_DATE);
    UPDATE orders SET status = 'shipped' WHERE order_id = p_order;
    RETURN v_tracking;
END;
$$;

-- Mark a shipped order as delivered.
CREATE FUNCTION deliver_order(p_order INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_status VARCHAR;
BEGIN
    SELECT status INTO v_status FROM orders WHERE order_id = p_order FOR UPDATE;
    IF v_status IS NULL THEN
        RAISE EXCEPTION 'order not found';
    ELSIF v_status <> 'shipped' THEN
        RAISE EXCEPTION 'only shipped orders can be delivered';
    END IF;

    UPDATE shipments SET delivered_at = GREATEST(CURRENT_DATE, shipped_at)
    WHERE order_id = p_order;
    UPDATE orders SET status = 'delivered' WHERE order_id = p_order;
END;
$$;
