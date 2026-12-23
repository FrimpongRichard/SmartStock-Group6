-- ONLY if you already ran the OLD schema.sql. This DELETES all SmartStock data.
drop table if exists sale_items, sales, expenses, stock_movements, products, businesses cascade;
drop function if exists move_stock, record_sale, get_report, add_product, adjust_stock, set_sale_status;
