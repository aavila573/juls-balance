-- =====================================================================
-- Juls Mobile · Balance diario · Etapa 1 (base)
-- Todo cambio de datos pasa por funciones (RPC) que corren en una sola
-- transacción: o se guarda todo o no se guarda nada.
-- =====================================================================

-- gen_random_uuid() viene incluido en Postgres

-- ---------- Usuarios y permisos ----------
create table if not exists perfiles (
  user_id uuid primary key,
  nombre text not null,
  rol text not null default 'admin' check (rol in ('admin','empleado')),
  activo boolean not null default true,
  creado timestamptz not null default now()
);

-- ---------- Configuración (una sola fila) ----------
create table if not exists config (
  id int primary key default 1 check (id = 1),
  nombre text not null default 'Juls Mobile',
  nit text not null default '902062597-2',
  direccion text not null default 'Calle 93 # 49C-274, Local 3, Barranquilla, Colombia',
  whatsapp text not null default '',
  instagram text not null default '',
  garantia text not null default '',
  condiciones text not null default '',
  bold_comision numeric not null default 5.5,
  siguiente_factura int not null default 1,
  version bigint not null default 0      -- sube con cada operación (control de choques)
);
insert into config (id) values (1) on conflict do nothing;

create table if not exists categorias_gasto (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  sistema boolean not null default false,
  orden int not null default 0
);
insert into categorias_gasto (nombre, sistema, orden) values
  ('Arriendo y servicios', false, 1), ('Nómina', false, 2), ('Publicidad', false, 3),
  ('Envíos y operación', false, 4), ('Comisión Bold', true, 90), ('4x1000', true, 91)
on conflict (nombre) do nothing;

-- ---------- Cuentas de dinero ----------
create table if not exists cuentas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null unique,
  tipo text not null check (tipo in ('efectivo','banco','datafono')),
  saldo numeric not null default 0,
  orden int not null default 0,
  activa boolean not null default true
);
insert into cuentas (nombre, tipo, orden) values
  ('Efectivo local','efectivo',1), ('Bancolombia','banco',2), ('Bold','datafono',3)
on conflict (nombre) do nothing;

-- ---------- Inventario ----------
-- seccion: nuevo | usado | accesorio | lote (otros lotes) | garantia | consulta | consignacion
create table if not exists inventario (
  id uuid primary key default gen_random_uuid(),
  seccion text not null check (seccion in ('nuevo','usado','accesorio','lote','garantia','consulta','consignacion')),
  modelo text not null,               -- formato corto: 15PM, 16E, o nombre del accesorio
  capacidad text not null default '', -- 256G, 1T ('' para accesorios)
  costo numeric not null default 0 check (costo >= 0),
  proveedor text not null default '',
  nota text not null default '',
  bateria text not null default '',
  fecha_ingreso date not null default (now() at time zone 'America/Bogota')::date,
  fecha_esperada date,                -- otros lotes: cuándo llega
  persona text not null default '',   -- consulta: a quién se prestó · garantía: cliente
  destino text not null default '',   -- otros lotes: a qué sección pasa al recibir
  creado timestamptz not null default now()
);

create table if not exists inventario_colores (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references inventario(id) on delete cascade,
  color text not null default '',
  cantidad int not null default 0 check (cantidad >= 0),
  imeis text[] not null default '{}'
);
create index if not exists inv_col_item on inventario_colores(item_id);

-- ---------- Por entregar ----------
create table if not exists por_entregar (
  id uuid primary key default gen_random_uuid(),
  cliente text not null,
  equipo text not null,
  fecha date not null,
  nota text not null default '',
  entregado boolean not null default false,
  creado timestamptz not null default now()
);

-- ---------- Por cobrar (con cuotas) ----------
create table if not exists por_cobrar (
  id uuid primary key default gen_random_uuid(),
  persona text not null,
  telefono text not null default '',
  concepto text not null default '',
  tipo text not null default 'cliente' check (tipo in ('cliente','financiera','prestamo','otro')),
  monto numeric not null check (monto >= 0),
  saldo numeric not null check (saldo >= 0),
  fecha_pago date,
  nota text not null default '',
  creado timestamptz not null default now()
);
create table if not exists cuotas (
  id uuid primary key default gen_random_uuid(),
  cobro_id uuid not null references por_cobrar(id) on delete cascade,
  numero int not null,
  fecha date not null,
  monto numeric not null check (monto >= 0),
  pagado numeric not null default 0 check (pagado >= 0)
);
create index if not exists cuotas_cobro on cuotas(cobro_id);

-- ---------- Deudas ----------
create table if not exists deudas (
  id uuid primary key default gen_random_uuid(),
  acreedor text not null,
  concepto text not null default '',
  tipo text not null default 'proveedor' check (tipo in ('proveedor','prestamo','anticipo','otro')),
  monto numeric not null check (monto >= 0),
  saldo numeric not null check (saldo >= 0),
  fecha_pago date,
  nota text not null default '',
  creado timestamptz not null default now()
);

-- ---------- Movimientos, cambios (para deshacer) y fotos diarias ----------
create table if not exists movimientos (
  id bigint generated always as identity primary key,
  creado timestamptz not null default now(),
  fecha date not null default (now() at time zone 'America/Bogota')::date,
  tipo text not null,
  descripcion text not null,
  usuario_id uuid,
  usuario text not null default '',
  deshecho boolean not null default false,
  deshecho_por text,
  marca text not null default ''          -- p. ej. 'diferencia sin explicar'
);
create index if not exists mov_fecha on movimientos(fecha desc, id desc);

create table if not exists cambios (
  id bigint generated always as identity primary key,
  mov_id bigint not null references movimientos(id) on delete cascade,
  tabla text not null,
  pk uuid,
  pk_int int,
  antes jsonb,
  despues jsonb
);
create index if not exists cambios_mov on cambios(mov_id);

create table if not exists cierres (
  fecha date primary key,
  balance jsonb not null,
  actualizado timestamptz not null default now()
);

-- =====================================================================
-- Seguridad: solo usuarios autorizados (fila activa en perfiles).
-- Lectura directa permitida; escritura SOLO por funciones.
-- =====================================================================
create or replace function es_usuario() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfiles where user_id = auth.uid() and activo);
$$;

do $$
declare t text;
begin
  foreach t in array array['perfiles','config','categorias_gasto','cuentas','inventario',
    'inventario_colores','por_entregar','por_cobrar','cuotas','deudas','movimientos','cambios','cierres']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists leer on %I', t);
    execute format('create policy leer on %I for select to authenticated using (es_usuario())', t);
  end loop;
end $$;

-- =====================================================================
-- Registro automático de cambios (para deshacer paso a paso)
-- =====================================================================
create or replace function _log_cambio() returns trigger
language plpgsql security definer set search_path = public as $$
declare m text := current_setting('app.mov_id', true);
begin
  if m is null or m = '' then return coalesce(new, old); end if;
  insert into cambios (mov_id, tabla, pk, pk_int, antes, despues) values (
    m::bigint, tg_table_name,
    case when tg_table_name = 'config' then null else coalesce(new.id, old.id)::text::uuid end,
    case when tg_table_name = 'config' then 1 end,
    case when tg_op = 'INSERT' then null else to_jsonb(old) end,
    case when tg_op = 'DELETE' then null else to_jsonb(new) end);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['config','categorias_gasto','cuentas','inventario','inventario_colores',
    'por_entregar','por_cobrar','cuotas','deudas']
  loop
    execute format('drop trigger if exists log_%1$s on %1$I', t);
    execute format('create trigger log_%1$s after insert or update or delete on %1$I for each row execute function _log_cambio()', t);
  end loop;
end $$;

-- =====================================================================
-- Cálculo del balance (patrimonio)
-- Patrimonio = inventario + otros lotes + garantías + consulta + por cobrar
--              + efectivo y bancos − deudas.   (consignación NO suma)
-- =====================================================================
create or replace function calcular_balance() returns jsonb
language sql stable security definer set search_path = public as $$
  with inv as (
    select i.seccion, sum(i.costo * c.cantidad) v, sum(c.cantidad) u
    from inventario i join inventario_colores c on c.item_id = i.id group by i.seccion
  ), s as (
    select
      coalesce((select v from inv where seccion='nuevo'),0) nuevos,
      coalesce((select v from inv where seccion='usado'),0) usados,
      coalesce((select v from inv where seccion='accesorio'),0) accesorios,
      coalesce((select v from inv where seccion='lote'),0) lotes,
      coalesce((select v from inv where seccion='garantia'),0) garantias,
      coalesce((select v from inv where seccion='consulta'),0) consulta,
      coalesce((select v from inv where seccion='consignacion'),0) consignacion,
      coalesce((select sum(saldo) from por_cobrar),0) por_cobrar,
      coalesce((select sum(saldo) from cuentas where activa),0) cuentas,
      coalesce((select sum(saldo) from deudas),0) deudas,
      coalesce((select jsonb_object_agg(nombre, saldo) from cuentas where activa),'{}'::jsonb) detalle_cuentas,
      coalesce((select sum(u) from inv where seccion in ('nuevo','usado')),0) equipos
  )
  select jsonb_build_object(
    'inventario', nuevos + usados + accesorios,
    'nuevos', nuevos, 'usados', usados, 'accesorios', accesorios,
    'lotes', lotes, 'garantias', garantias, 'consulta', consulta, 'consignacion', consignacion,
    'por_cobrar', por_cobrar, 'cuentas', cuentas, 'detalle_cuentas', detalle_cuentas,
    'deudas', deudas, 'equipos', equipos,
    'activos', nuevos + usados + accesorios + lotes + garantias + consulta + por_cobrar + cuentas,
    'patrimonio', nuevos + usados + accesorios + lotes + garantias + consulta + por_cobrar + cuentas - deudas)
  from s;
$$;

create or replace function hoy() returns date language sql stable set search_path = public as $$
  select (now() at time zone 'America/Bogota')::date $$;

-- =====================================================================
-- Inicio y fin de cada operación
-- =====================================================================
create or replace function _iniciar(p_version bigint, p_tipo text, p_desc text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v bigint; m bigint; nom text;
begin
  select nombre into nom from perfiles where user_id = auth.uid() and activo;
  if nom is null then raise exception 'NO_AUTORIZADO: tu usuario no tiene permiso para guardar.'; end if;
  select version into v from config where id = 1 for update;
  if p_version is not null and p_version <> v then
    raise exception 'CONFLICTO: otra persona guardó un cambio mientras escribías. Revisa el balance actualizado.';
  end if;
  perform set_config('app.mov_id', '', true);
  update config set version = version + 1 where id = 1;
  insert into movimientos (tipo, descripcion, usuario_id, usuario)
    values (p_tipo, p_desc, auth.uid(), nom) returning id into m;
  perform set_config('app.mov_id', m::text, true);
  return m;
end $$;

create or replace function _terminar() returns jsonb
language plpgsql security definer set search_path = public as $$
declare b jsonb := calcular_balance(); v bigint;
begin
  perform set_config('app.mov_id', '', true);
  insert into cierres (fecha, balance, actualizado) values (hoy(), b, now())
    on conflict (fecha) do update set balance = excluded.balance, actualizado = now();
  select version into v from config where id = 1;
  return jsonb_build_object('ok', true, 'version', v, 'balance', b);
end $$;

-- =====================================================================
-- Operaciones de la etapa 1
-- =====================================================================

-- Configuración del negocio
create or replace function guardar_config(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform _iniciar(p_version, 'config', 'Actualizó la configuración del negocio');
  update config set
    nombre = coalesce(p->>'nombre', nombre), nit = coalesce(p->>'nit', nit),
    direccion = coalesce(p->>'direccion', direccion), whatsapp = coalesce(p->>'whatsapp', whatsapp),
    instagram = coalesce(p->>'instagram', instagram), garantia = coalesce(p->>'garantia', garantia),
    condiciones = coalesce(p->>'condiciones', condiciones),
    bold_comision = coalesce((p->>'bold_comision')::numeric, bold_comision)
  where id = 1;
  return _terminar();
end $$;

-- Saldo de una cuenta (carga inicial / edición)
create or replace function fijar_saldo_cuenta(p_version bigint, p_cuenta uuid, p_saldo numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n text; s numeric;
begin
  select nombre, saldo into n, s from cuentas where id = p_cuenta;
  if n is null then raise exception 'La cuenta no existe.'; end if;
  perform _iniciar(p_version, 'saldo_inicial', format('Saldo de %s: %s → %s', n, s, p_saldo));
  update cuentas set saldo = p_saldo where id = p_cuenta;
  return _terminar();
end $$;

-- Varios saldos a la vez (un solo movimiento). p: [{id, saldo}]
create or replace function fijar_saldos(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; txt text := '';
begin
  select string_agg(format('%s: %s → %s', c.nombre, c.saldo, (e->>'saldo')::numeric), ' · ') into txt
    from jsonb_array_elements(p) e join cuentas c on c.id = (e->>'id')::uuid;
  if txt is null then raise exception 'No hay saldos para guardar.'; end if;
  perform _iniciar(p_version, 'saldo_inicial', 'Saldos: ' || txt);
  for x in select * from jsonb_array_elements(p) loop
    update cuentas set saldo = (x->>'saldo')::numeric where id = (x->>'id')::uuid;
  end loop;
  return _terminar();
end $$;

-- Crear o editar un ítem de inventario con sus colores
-- p: {id?, seccion, modelo, capacidad, costo, proveedor, nota, bateria, fecha_ingreso,
--     fecha_esperada, persona, destino, colores:[{color, cantidad, imeis:[..]}]}
create or replace function guardar_item(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare vid uuid := nullif(p->>'id','')::uuid; c jsonb; total int := 0; nuevo boolean;
begin
  nuevo := vid is null;
  select coalesce(sum((x->>'cantidad')::int),0) into total from jsonb_array_elements(coalesce(p->'colores','[]')) x;
  perform _iniciar(p_version, case when nuevo then 'inventario_alta' else 'inventario_edicion' end,
    format('%s %s %s %s · %s und · costo %s',
      case when nuevo then 'Agregó' else 'Editó' end, p->>'seccion', p->>'modelo',
      coalesce(p->>'capacidad',''), total, p->>'costo'));
  if nuevo then
    insert into inventario (seccion, modelo, capacidad, costo, proveedor, nota, bateria, fecha_ingreso, fecha_esperada, persona, destino)
    values (p->>'seccion', p->>'modelo', coalesce(p->>'capacidad',''), coalesce((p->>'costo')::numeric,0),
      coalesce(p->>'proveedor',''), coalesce(p->>'nota',''), coalesce(p->>'bateria',''),
      coalesce(nullif(p->>'fecha_ingreso','')::date, hoy()), nullif(p->>'fecha_esperada','')::date,
      coalesce(p->>'persona',''), coalesce(p->>'destino',''))
    returning id into vid;
  else
    update inventario set seccion = p->>'seccion', modelo = p->>'modelo', capacidad = coalesce(p->>'capacidad',''),
      costo = coalesce((p->>'costo')::numeric,0), proveedor = coalesce(p->>'proveedor',''), nota = coalesce(p->>'nota',''),
      bateria = coalesce(p->>'bateria',''), fecha_ingreso = coalesce(nullif(p->>'fecha_ingreso','')::date, fecha_ingreso),
      fecha_esperada = nullif(p->>'fecha_esperada','')::date, persona = coalesce(p->>'persona',''),
      destino = coalesce(p->>'destino','')
    where id = vid;
    if not found then raise exception 'El equipo ya no existe (quizá otra persona lo borró).'; end if;
    delete from inventario_colores where item_id = vid;
  end if;
  for c in select * from jsonb_array_elements(coalesce(p->'colores','[]')) loop
    insert into inventario_colores (item_id, color, cantidad, imeis)
    values (vid, coalesce(c->>'color',''), coalesce((c->>'cantidad')::int,0),
      coalesce(array(select jsonb_array_elements_text(c->'imeis')), '{}'));
  end loop;
  return _terminar() || jsonb_build_object('id', vid);
end $$;

create or replace function borrar_item(p_version bigint, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r inventario;
begin
  select * into r from inventario where id = p_id;
  if r.id is null then raise exception 'El equipo ya no existe.'; end if;
  perform _iniciar(p_version, 'inventario_baja', format('Eliminó %s %s %s', r.seccion, r.modelo, r.capacidad));
  delete from inventario where id = p_id;
  return _terminar();
end $$;

-- Por entregar
create or replace function guardar_entrega(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare vid uuid := nullif(p->>'id','')::uuid;
begin
  perform _iniciar(p_version, 'por_entregar', format('%s entrega: %s → %s',
    case when vid is null then 'Nueva' else 'Editó' end, p->>'equipo', p->>'cliente'));
  if vid is null then
    insert into por_entregar (cliente, equipo, fecha, nota) values (p->>'cliente', p->>'equipo',
      coalesce(nullif(p->>'fecha','')::date, hoy()), coalesce(p->>'nota','')) returning id into vid;
  else
    update por_entregar set cliente = p->>'cliente', equipo = p->>'equipo',
      fecha = coalesce(nullif(p->>'fecha','')::date, fecha), nota = coalesce(p->>'nota',''),
      entregado = coalesce((p->>'entregado')::boolean, entregado) where id = vid;
  end if;
  return _terminar();
end $$;

create or replace function borrar_entrega(p_version bigint, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r por_entregar;
begin
  select * into r from por_entregar where id = p_id;
  if r.id is null then raise exception 'Ya no existe.'; end if;
  perform _iniciar(p_version, 'por_entregar', format('Eliminó entrega %s → %s', r.equipo, r.cliente));
  delete from por_entregar where id = p_id;
  return _terminar();
end $$;

-- Por cobrar con cuotas. p: {id?, persona, telefono, concepto, tipo, monto, saldo?, fecha_pago, nota, cuotas:[{fecha, monto}]}
create or replace function guardar_cobro(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare vid uuid := nullif(p->>'id','')::uuid; c jsonb; n int := 0; m numeric := (p->>'monto')::numeric;
begin
  if m is null or m < 0 then raise exception 'El monto no es válido.'; end if;
  perform _iniciar(p_version, 'por_cobrar', format('%s cuenta por cobrar: %s · %s',
    case when vid is null then 'Nueva' else 'Editó' end, p->>'persona', m));
  if vid is null then
    insert into por_cobrar (persona, telefono, concepto, tipo, monto, saldo, fecha_pago, nota)
    values (p->>'persona', coalesce(p->>'telefono',''), coalesce(p->>'concepto',''), coalesce(nullif(p->>'tipo',''),'cliente'),
      m, coalesce((p->>'saldo')::numeric, m), nullif(p->>'fecha_pago','')::date, coalesce(p->>'nota',''))
    returning id into vid;
  else
    update por_cobrar set persona = p->>'persona', telefono = coalesce(p->>'telefono',''),
      concepto = coalesce(p->>'concepto',''), tipo = coalesce(nullif(p->>'tipo',''),'cliente'), monto = m,
      saldo = coalesce((p->>'saldo')::numeric, saldo), fecha_pago = nullif(p->>'fecha_pago','')::date,
      nota = coalesce(p->>'nota','') where id = vid;
    if not found then raise exception 'La cuenta por cobrar ya no existe.'; end if;
    delete from cuotas where cobro_id = vid;
  end if;
  for c in select * from jsonb_array_elements(coalesce(p->'cuotas','[]')) loop
    n := n + 1;
    insert into cuotas (cobro_id, numero, fecha, monto, pagado)
    values (vid, n, (c->>'fecha')::date, (c->>'monto')::numeric, coalesce((c->>'pagado')::numeric,0));
  end loop;
  -- si tiene cuotas, la fecha de pago es la de la próxima cuota
  if n > 0 then
    update por_cobrar set fecha_pago = (select min(fecha) from cuotas where cobro_id = vid and pagado < monto) where id = vid;
  end if;
  return _terminar();
end $$;

create or replace function borrar_cobro(p_version bigint, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r por_cobrar;
begin
  select * into r from por_cobrar where id = p_id;
  if r.id is null then raise exception 'Ya no existe.'; end if;
  perform _iniciar(p_version, 'por_cobrar', format('Eliminó cuenta por cobrar de %s (%s)', r.persona, r.saldo));
  delete from por_cobrar where id = p_id;
  return _terminar();
end $$;

-- Recibir un cobro (abono) a una cuenta de dinero. Reparte en cuotas en orden.
create or replace function registrar_cobro(p_version bigint, p_cobro uuid, p_cuenta uuid, p_monto numeric, p_nota text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare r por_cobrar; cta text; resto numeric := p_monto; q cuotas; aplica numeric;
begin
  select * into r from por_cobrar where id = p_cobro;
  if r.id is null then raise exception 'La cuenta por cobrar ya no existe.'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'El monto debe ser mayor que cero.'; end if;
  if p_monto > r.saldo then raise exception 'El abono (%) es mayor que lo que debe (%).', p_monto, r.saldo; end if;
  select nombre into cta from cuentas where id = p_cuenta;
  if cta is null then raise exception 'Elige la cuenta donde entró la plata.'; end if;
  perform _iniciar(p_version, 'cobro', format('Cobro de %s: %s a %s%s', r.persona, p_monto, cta,
    case when coalesce(p_nota,'') <> '' then ' · ' || p_nota else '' end));
  update cuentas set saldo = saldo + p_monto where id = p_cuenta;
  update por_cobrar set saldo = saldo - p_monto where id = p_cobro;
  for q in select * from cuotas where cobro_id = p_cobro and pagado < monto order by numero loop
    exit when resto <= 0;
    aplica := least(resto, q.monto - q.pagado);
    update cuotas set pagado = pagado + aplica where id = q.id;
    resto := resto - aplica;
  end loop;
  if exists (select 1 from cuotas where cobro_id = p_cobro) then
    update por_cobrar set fecha_pago = (select min(fecha) from cuotas where cobro_id = p_cobro and pagado < monto) where id = p_cobro;
  end if;
  return _terminar();
end $$;

-- Deudas. p: {id?, acreedor, concepto, tipo, monto, saldo?, fecha_pago, nota}
create or replace function guardar_deuda(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare vid uuid := nullif(p->>'id','')::uuid; m numeric := (p->>'monto')::numeric;
begin
  if m is null or m < 0 then raise exception 'El monto no es válido.'; end if;
  perform _iniciar(p_version, 'deuda', format('%s deuda con %s · %s',
    case when vid is null then 'Nueva' else 'Editó' end, p->>'acreedor', m));
  if vid is null then
    insert into deudas (acreedor, concepto, tipo, monto, saldo, fecha_pago, nota)
    values (p->>'acreedor', coalesce(p->>'concepto',''), coalesce(nullif(p->>'tipo',''),'proveedor'), m,
      coalesce((p->>'saldo')::numeric, m), nullif(p->>'fecha_pago','')::date, coalesce(p->>'nota',''));
  else
    update deudas set acreedor = p->>'acreedor', concepto = coalesce(p->>'concepto',''),
      tipo = coalesce(nullif(p->>'tipo',''),'proveedor'), monto = m, saldo = coalesce((p->>'saldo')::numeric, saldo),
      fecha_pago = nullif(p->>'fecha_pago','')::date, nota = coalesce(p->>'nota','') where id = vid;
    if not found then raise exception 'La deuda ya no existe.'; end if;
  end if;
  return _terminar();
end $$;

create or replace function borrar_deuda(p_version bigint, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r deudas;
begin
  select * into r from deudas where id = p_id;
  if r.id is null then raise exception 'Ya no existe.'; end if;
  perform _iniciar(p_version, 'deuda', format('Eliminó deuda con %s (%s)', r.acreedor, r.saldo));
  delete from deudas where id = p_id;
  return _terminar();
end $$;

-- =====================================================================
-- Deshacer paso a paso: solo el último movimiento no deshecho.
-- =====================================================================
create or replace function deshacer_ultimo(p_version bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m movimientos; c cambios; nom text; v bigint; cols text;
begin
  select nombre into nom from perfiles where user_id = auth.uid() and activo;
  if nom is null then raise exception 'NO_AUTORIZADO: tu usuario no tiene permiso para guardar.'; end if;
  select version into v from config where id = 1 for update;
  if p_version is not null and p_version <> v then
    raise exception 'CONFLICTO: otra persona guardó un cambio. Revisa el historial actualizado antes de deshacer.';
  end if;
  select * into m from movimientos where not deshecho and tipo <> 'deshacer' order by id desc limit 1;
  if m.id is null then raise exception 'No hay nada para deshacer.'; end if;
  perform set_config('app.mov_id', '', true);  -- no registrar la reversa como cambios
  -- 1) quitar lo creado y revertir lo editado (del más nuevo al más viejo)
  for c in select * from cambios where mov_id = m.id order by id desc loop
    if c.antes is null then
      execute format('delete from %I where id = $1', c.tabla) using c.pk;
    elsif c.despues is null then
      null; -- se repone en el paso 2
    elsif c.tabla = 'config' then
      -- restaurar config pero sin bajar la versión
      update config set nombre = c.antes->>'nombre', nit = c.antes->>'nit', direccion = c.antes->>'direccion',
        whatsapp = c.antes->>'whatsapp', instagram = c.antes->>'instagram', garantia = c.antes->>'garantia',
        condiciones = c.antes->>'condiciones', bold_comision = (c.antes->>'bold_comision')::numeric,
        siguiente_factura = (c.antes->>'siguiente_factura')::int where id = 1;
    else
      select string_agg(quote_ident(column_name), ',') into cols
        from information_schema.columns where table_schema = 'public' and table_name = c.tabla;
      execute format('update %1$I set (%2$s) = (select %2$s from jsonb_populate_record(null::%1$I, $1)) where id = $2',
        c.tabla, cols) using c.antes, c.pk;
    end if;
  end loop;
  -- 2) reponer lo borrado: primero las tablas "padre", luego las "hijas"
  for c in select * from cambios where mov_id = m.id and despues is null
           order by case tabla when 'inventario' then 0 when 'por_cobrar' then 0 else 1 end, id loop
    execute format('insert into %1$I select * from jsonb_populate_record(null::%1$I, $1)', c.tabla) using c.antes;
  end loop;
  update movimientos set deshecho = true, deshecho_por = nom where id = m.id;
  update config set version = version + 1 where id = 1;
  insert into movimientos (tipo, descripcion, usuario_id, usuario)
    values ('deshacer', 'Deshizo: ' || m.descripcion, auth.uid(), nom);
  return _terminar();
end $$;

-- Estado completo para la app (una sola llamada)
create or replace function estado() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_usuario() then raise exception 'NO_AUTORIZADO: tu usuario no tiene permiso.'; end if;
  return jsonb_build_object(
    'yo', (select to_jsonb(p) from perfiles p where user_id = auth.uid()),
    'config', (select to_jsonb(c) from config c where id = 1),
    'balance', calcular_balance(),
    'cuentas', coalesce((select jsonb_agg(to_jsonb(c) order by c.orden) from cuentas c where activa), '[]'),
    'categorias', coalesce((select jsonb_agg(to_jsonb(c) order by c.orden) from categorias_gasto c), '[]'),
    'inventario', coalesce((select jsonb_agg(to_jsonb(i) || jsonb_build_object('colores',
        coalesce((select jsonb_agg(to_jsonb(c) order by c.color) from inventario_colores c where c.item_id = i.id), '[]'))
        order by i.seccion, i.modelo, i.capacidad) from inventario i), '[]'),
    'por_entregar', coalesce((select jsonb_agg(to_jsonb(e) order by e.fecha) from por_entregar e where not entregado), '[]'),
    'por_cobrar', coalesce((select jsonb_agg(to_jsonb(r) || jsonb_build_object('cuotas',
        coalesce((select jsonb_agg(to_jsonb(q) order by q.numero) from cuotas q where q.cobro_id = r.id), '[]'))
        order by r.fecha_pago nulls last) from por_cobrar r where saldo > 0), '[]'),
    'deudas', coalesce((select jsonb_agg(to_jsonb(d) order by d.fecha_pago nulls last) from deudas d where saldo > 0), '[]'),
    'hoy', hoy()
  );
end $$;

-- Permisos de ejecución: solo usuarios con sesión
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function estado(), calcular_balance(), es_usuario(), hoy(),
  guardar_config(bigint,jsonb), fijar_saldo_cuenta(bigint,uuid,numeric), fijar_saldos(bigint,jsonb), guardar_item(bigint,jsonb),
  borrar_item(bigint,uuid), guardar_entrega(bigint,jsonb), borrar_entrega(bigint,uuid),
  guardar_cobro(bigint,jsonb), borrar_cobro(bigint,uuid), registrar_cobro(bigint,uuid,uuid,numeric,text),
  guardar_deuda(bigint,jsonb), borrar_deuda(bigint,uuid), deshacer_ultimo(bigint)
to authenticated;

-- Lectura para usuarios con sesión (RLS decide qué filas). Escritura solo por funciones.
grant usage on schema public to authenticated;
grant select on all tables in schema public to authenticated;
-- Nadie escribe directo en las tablas: todo pasa por las funciones de arriba.
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;
revoke all on all tables in schema public from anon;
