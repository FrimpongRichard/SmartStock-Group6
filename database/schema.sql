create table businesses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table products (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  name text not null,
  sku text not null,
  category text not null,
  price numeric(12,2) not null check (price >= 0),
  cost numeric(12,2) not null check (cost >= 0),
  stock integer not null default 0 check (stock >= 0),
  reorder_level integer not null default 0 check (reorder_level >= 0),
  is_active boolean not null default true
);
create unique index products_sku on products (business_id, upper(sku)) where is_active;
create table stock_movements (
  id bigint generated always as identity primary key,
  business_id uuid not null references businesses(id) on delete cascade,
  product_id uuid not null references products(id),
  type text not null check (type in ('in','out')),
  quantity integer not null check (quantity > 0),
  reason text not null,
  note text not null default '',
  date date not null default current_date
);
create table sales (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity (start with 1001),
  business_id uuid not null references businesses(id) on delete cascade,
  product_id uuid not null references products(id),
  customer text not null default 'Walk-in customer',
  quantity integer not null check (quantity > 0),
  unit_price numeric(12,2) not null,
  unit_cost numeric(12,2) not null,
  payment text not null check (payment in ('Mobile Money','Cash','Card')),
  status text not null check (status in ('Completed','Pending','Refunded')),
  date date not null default current_date
);
create table expenses (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  date date not null default current_date,
  description text not null,
  category text not null,
  amount numeric(12,2) not null check (amount > 0),
  paid_to text not null default '',
  payment text not null check (payment in ('Mobile Money','Cash','Card'))
);

alter table businesses enable row level security;
alter table products enable row level security;
alter table stock_movements enable row level security;
alter table sales enable row level security;
alter table expenses enable row level security;
grant all on businesses, products, stock_movements, sales, expenses to service_role;

create function add_product(p_business uuid, p_name text, p_sku text, p_category text,
  p_price numeric, p_cost numeric, p_stock int, p_reorder int)
returns products language plpgsql as $$
declare r products;
begin
  insert into products (business_id, name, sku, category, price, cost, stock, reorder_level)
  values (p_business, p_name, p_sku, p_category, p_price, p_cost, p_stock, p_reorder) returning * into r;
  if p_stock > 0 then
    insert into stock_movements (business_id, product_id, type, quantity, reason)
    values (p_business, r.id, 'in', p_stock, 'Opening stock');
  end if;
  return r;
end $$;

create function adjust_stock(p_business uuid, p_product uuid, p_type text, p_qty int,
  p_reason text, p_note text default '', p_date date default current_date)
returns void language plpgsql as $$
begin
  update products set stock = stock + case when p_type = 'in' then p_qty else -p_qty end
   where id = p_product and business_id = p_business and is_active
     and (p_type = 'in' or stock >= p_qty);
  if not found then raise exception 'Product not found or not enough stock'; end if;
  insert into stock_movements (business_id, product_id, type, quantity, reason, note, date)
  values (p_business, p_product, p_type, p_qty, p_reason, p_note, p_date);
end $$;

create function record_sale(p_business uuid, p_product uuid, p_qty int, p_customer text,
  p_payment text, p_status text, p_date date)
returns uuid language plpgsql as $$
declare p products; s sales;
begin
  if p_status = 'Refunded' then raise exception 'A new sale cannot be refunded'; end if;
  select * into p from products where id = p_product and business_id = p_business and is_active for update;
  if not found then raise exception 'Product not found'; end if;
  insert into sales (business_id, product_id, customer, quantity, unit_price, unit_cost, payment, status, date)
  values (p_business, p_product, p_customer, p_qty, p.price, p.cost, p_payment, p_status, p_date) returning * into s;
  perform adjust_stock(p_business, p_product, 'out', p_qty, 'Sale INV-' || s.number, '', p_date);
  return s.id;
end $$;

create function set_sale_status(p_business uuid, p_sale uuid, p_status text)
returns void language plpgsql as $$
declare s sales;
begin
  select * into s from sales where id = p_sale and business_id = p_business for update;
  if not found then raise exception 'Sale not found'; end if;
  if s.status = p_status then return; end if;
  if s.status = 'Refunded' or p_status = 'Pending' then raise exception 'That status change is not allowed'; end if;
  update sales set status = p_status where id = s.id;
  if p_status = 'Refunded' then
    update products set stock = stock + s.quantity where id = s.product_id;
    insert into stock_movements (business_id, product_id, type, quantity, reason)
    values (p_business, s.product_id, 'in', s.quantity, 'Refund INV-' || s.number);
  end if;
end $$;

revoke execute on function add_product, adjust_stock, record_sale, set_sale_status from public, anon, authenticated;
grant execute on function add_product, adjust_stock, record_sale, set_sale_status to service_role;
