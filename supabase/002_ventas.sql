-- =====================================================================
-- Etapa 2 · Ventas
-- =====================================================================

alter table por_cobrar add column if not exists cedula text not null default '';
alter table por_cobrar add column if not exists venta_id uuid;
alter table inventario add column if not exists venta_id uuid;      -- equipo recibido en parte de pago

create table if not exists ventas (
  id uuid primary key default gen_random_uuid(),
  numero int not null unique,
  fecha date not null,
  creado timestamptz not null default now(),
  cliente text not null default '',
  cedula text not null default '',
  telefono text not null default '',
  tipo_cliente text not null default 'detal' check (tipo_cliente in ('detal','mayor')),
  origen text not null default '',
  nota text not null default '',
  total numeric not null default 0,
  costo numeric not null default 0,
  ganancia numeric not null default 0,
  comision_bold numeric not null default 0,
  pagos jsonb not null default '[]',        -- [{cuenta_id, cuenta, monto}]
  financieras jsonb not null default '[]',  -- [{nombre, monto}]
  partes jsonb not null default '[]',       -- equipos recibidos en parte de pago
  pendiente numeric not null default 0,
  pendiente_fecha date,
  faltan_datos boolean not null default false,
  estado text not null default 'activa' check (estado in ('activa','anulada')),
  anulada_motivo text not null default '',
  usuario text not null default '',
  editada timestamptz
);
create index if not exists ventas_fecha on ventas(fecha desc);

create table if not exists venta_items (
  id uuid primary key default gen_random_uuid(),
  venta_id uuid not null references ventas(id) on delete cascade,
  item_id uuid,                 -- ítem de inventario de donde salió
  seccion text not null,
  modelo text not null,
  capacidad text not null default '',
  color text not null default '',
  imei text not null default '',
  cantidad int not null default 1 check (cantidad > 0),
  precio numeric not null check (precio >= 0),
  costo numeric not null default 0,
  proveedor text not null default '',
  fecha_ingreso date,
  devuelto boolean not null default false
);
create index if not exists vi_venta on venta_items(venta_id);
create index if not exists vi_imei on venta_items(imei) where imei <> '';

create table if not exists gastos (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  creado timestamptz not null default now(),
  categoria text not null,
  descripcion text not null default '',
  monto numeric not null check (monto >= 0),
  cuenta_id uuid references cuentas(id),
  venta_id uuid
);
create index if not exists gastos_fecha on gastos(fecha desc);

create table if not exists devoluciones (
  id uuid primary key default gen_random_uuid(),
  venta_id uuid not null references ventas(id),
  venta_item_id uuid references venta_items(id),
  tipo text not null check (tipo in ('devolucion','garantia')),
  fecha date not null,
  creado timestamptz not null default now(),
  monto numeric not null default 0,
  cuenta_id uuid references cuentas(id),
  descripcion text not null default ''
);

-- Seguridad y registro de cambios para las tablas nuevas
do $$
declare t text;
begin
  foreach t in array array['ventas','venta_items','gastos','devoluciones'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists leer on %I', t);
    execute format('create policy leer on %I for select to authenticated using (es_usuario())', t);
    execute format('drop trigger if exists log_%1$s on %1$I', t);
    execute format('create trigger log_%1$s after insert or update or delete on %1$I for each row execute function _log_cambio()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Deshacer: orden inverso estricto
-- ---------------------------------------------------------------------
-- Llaves foráneas diferibles: permiten reponer filas en cualquier orden dentro de la misma operación
alter table inventario_colores alter constraint inventario_colores_item_id_fkey deferrable initially immediate;
alter table cuotas alter constraint cuotas_cobro_id_fkey deferrable initially immediate;
alter table venta_items alter constraint venta_items_venta_id_fkey deferrable initially immediate;
alter table devoluciones alter constraint devoluciones_venta_id_fkey deferrable initially immediate;
alter table devoluciones alter constraint devoluciones_venta_item_id_fkey deferrable initially immediate;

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
  perform set_config('app.mov_id', '', true);
  set constraints all deferred;   -- las llaves se revisan al final, así el orden inverso estricto funciona
  for c in select * from cambios where mov_id = m.id order by id desc loop
    if c.antes is null then
      execute format('delete from %I where id = $1', c.tabla) using c.pk;
    elsif c.despues is null then
      execute format('insert into %1$I select * from jsonb_populate_record(null::%1$I, $1) on conflict (id) do nothing', c.tabla) using c.antes;
    elsif c.tabla = 'config' then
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
  update movimientos set deshecho = true, deshecho_por = nom where id = m.id;
  update config set version = version + 1 where id = 1;
  insert into movimientos (tipo, descripcion, usuario_id, usuario)
    values ('deshacer', 'Deshizo: ' || m.descripcion, auth.uid(), nom);
  return _terminar();
end $$;

-- ---------------------------------------------------------------------
-- Inventario: sacar y devolver unidades
-- ---------------------------------------------------------------------
-- Saca n unidades de un color. Quita el IMEI de la lista si está. Borra el color/ítem si queda en 0.
create or replace function _sacar_inventario(p_color uuid, p_n int, p_imei text) returns inventario
language plpgsql security definer set search_path = public as $$
declare c inventario_colores; i inventario;
begin
  select * into c from inventario_colores where id = p_color for update;
  if c.id is null then raise exception 'Uno de los equipos ya no está en el inventario (quizá otra persona lo vendió). Revisa la lista.'; end if;
  select * into i from inventario where id = c.item_id;
  if c.cantidad < p_n then
    raise exception 'Solo quedan % unidades de % % %.', c.cantidad, i.modelo, i.capacidad, c.color;
  end if;
  update inventario_colores set cantidad = cantidad - p_n,
    imeis = case when coalesce(p_imei,'') <> '' then array_remove(imeis, p_imei) else imeis end
  where id = p_color;
  if c.cantidad - p_n = 0 then
    delete from inventario_colores where id = p_color;
    if not exists (select 1 from inventario_colores where item_id = i.id) then delete from inventario where id = i.id; end if;
  end if;
  return i;
end $$;

-- Devuelve unidades al inventario usando la "foto" guardada en la venta.
create or replace function _devolver_inventario(vi venta_items, p_seccion text default null) returns void
language plpgsql security definer set search_path = public as $$
declare iid uuid := vi.item_id; cid uuid; sec text := coalesce(p_seccion, vi.seccion);
begin
  if iid is null or not exists (select 1 from inventario where id = iid) or
     (p_seccion is not null and (select seccion from inventario where id = iid) <> p_seccion) then
    -- buscar un ítem igual en esa sección; si no hay, recrearlo
    select id into iid from inventario where seccion = sec and modelo = vi.modelo and capacidad = vi.capacidad
      and costo = vi.costo and venta_id is null order by (id = vi.item_id) desc limit 1;
    if iid is null then
      insert into inventario (id, seccion, modelo, capacidad, costo, proveedor, fecha_ingreso)
      values (case when p_seccion is null and not exists (select 1 from inventario where id = vi.item_id) then coalesce(vi.item_id, gen_random_uuid()) else gen_random_uuid() end,
        sec, vi.modelo, vi.capacidad, vi.costo, vi.proveedor, coalesce(vi.fecha_ingreso, hoy()))
      returning id into iid;
    end if;
  end if;
  select id into cid from inventario_colores where item_id = iid and color = vi.color limit 1;
  if cid is null then
    insert into inventario_colores (item_id, color, cantidad, imeis)
    values (iid, vi.color, vi.cantidad, case when vi.imei <> '' then array[vi.imei] else '{}' end);
  else
    update inventario_colores set cantidad = cantidad + vi.cantidad,
      imeis = case when vi.imei <> '' and not (vi.imei = any(imeis)) then imeis || vi.imei else imeis end
    where id = cid;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Revertir los efectos de una venta (para corregir o anular)
-- Devuelve el total de abonos que ya se habían recibido sobre lo pendiente.
-- ---------------------------------------------------------------------
create or replace function _revertir_venta(p_id uuid, p_anular boolean) returns numeric
language plpgsql security definer set search_path = public as $$
declare v ventas; vi venta_items; x jsonb; r por_cobrar; abonos numeric := 0; bold uuid;
begin
  select * into v from ventas where id = p_id for update;
  if v.id is null then raise exception 'La factura ya no existe.'; end if;
  if v.estado = 'anulada' then raise exception 'La factura % ya está anulada.', v.numero; end if;
  if exists (select 1 from devoluciones where venta_id = p_id) then
    raise exception 'La factura % tiene devoluciones o garantías registradas; no se puede % .', v.numero,
      case when p_anular then 'anular' else 'corregir' end;
  end if;
  -- equipos vendidos vuelven al inventario
  for vi in select * from venta_items where venta_id = p_id loop
    perform _devolver_inventario(vi);
  end loop;
  -- plata recibida sale de las cuentas
  for x in select * from jsonb_array_elements(v.pagos) loop
    update cuentas set saldo = saldo - (x->>'monto')::numeric where id = (x->>'cuenta_id')::uuid;
  end loop;
  -- comisión Bold: se borra el gasto y vuelve a la cuenta
  if v.comision_bold > 0 then
    select cuenta_id into bold from gastos where venta_id = p_id and categoria = 'Comisión Bold' limit 1;
    if bold is not null then update cuentas set saldo = saldo + v.comision_bold where id = bold; end if;
    delete from gastos where venta_id = p_id and categoria = 'Comisión Bold';
  end if;
  -- cuentas por cobrar de la venta (cliente y financieras)
  for r in select * from por_cobrar where venta_id = p_id loop
    abonos := abonos + (r.monto - r.saldo);
    delete from por_cobrar where id = r.id;
  end loop;
  -- equipos recibidos en parte de pago salen del inventario (si ya se vendieron, no se puede)
  if (select count(*) from inventario where venta_id = p_id) < jsonb_array_length(v.partes) then
    raise exception 'Un equipo recibido en parte de pago de la factura % ya se vendió o se movió; no se puede revertir.', v.numero;
  end if;
  delete from inventario where venta_id = p_id;
  delete from venta_items where venta_id = p_id;
  return abonos;
end $$;

-- ---------------------------------------------------------------------
-- Aplicar una venta (nueva o corregida). p: ver app.js (formVenta)
-- ---------------------------------------------------------------------
create or replace function _aplicar_venta(vid uuid, p jsonb, abonos_previos numeric) returns ventas
language plpgsql security definer set search_path = public as $$
declare x jsonb; i inventario; v ventas; v_total numeric := 0; v_costo numeric := 0; pagado numeric := 0;
  pend numeric; v_comision numeric := coalesce((p->>'comision_bold')::numeric, 0); bold uuid; nombre_cta text;
  v_pagos jsonb := '[]'; v_color text; nid uuid; vfecha date := coalesce(nullif(p->>'fecha','')::date, hoy());
  q jsonb; n int := 0; saldo_cli numeric;
begin
  if jsonb_array_length(coalesce(p->'items','[]')) = 0 then raise exception 'Agrega al menos un equipo o accesorio.'; end if;
  select * into v from ventas where id = vid;
  -- equipos
  for x in select * from jsonb_array_elements(p->'items') loop
    if (x->>'precio') is null or (x->>'precio')::numeric < 0 then raise exception 'Falta el precio de un equipo.'; end if;
    select color into v_color from inventario_colores where id = (x->>'color_id')::uuid;
    i := _sacar_inventario((x->>'color_id')::uuid, coalesce((x->>'cantidad')::int,1), x->>'imei');
    insert into venta_items (venta_id, item_id, seccion, modelo, capacidad, color, imei, cantidad, precio, costo, proveedor, fecha_ingreso)
    values (vid, i.id, i.seccion, i.modelo, i.capacidad, coalesce(v_color,''),
      coalesce(x->>'imei',''), coalesce((x->>'cantidad')::int,1), (x->>'precio')::numeric, i.costo, i.proveedor, i.fecha_ingreso);
    v_total := v_total + (x->>'precio')::numeric * coalesce((x->>'cantidad')::int,1);
    v_costo := v_costo + i.costo * coalesce((x->>'cantidad')::int,1);
  end loop;
  -- pagos a cuentas
  for x in select * from jsonb_array_elements(coalesce(p->'pagos','[]')) loop
    continue when coalesce((x->>'monto')::numeric,0) = 0;
    select nombre into nombre_cta from cuentas where id = (x->>'cuenta_id')::uuid;
    if nombre_cta is null then raise exception 'Una de las cuentas de pago no existe.'; end if;
    update cuentas set saldo = saldo + (x->>'monto')::numeric where id = (x->>'cuenta_id')::uuid;
    v_pagos := v_pagos || jsonb_build_object('cuenta_id', x->>'cuenta_id', 'cuenta', nombre_cta, 'monto', (x->>'monto')::numeric);
    pagado := pagado + (x->>'monto')::numeric;
  end loop;
  -- comisión Bold como gasto
  if v_comision > 0 then
    select (e->>'cuenta_id')::uuid into bold from jsonb_array_elements(v_pagos) e
      join cuentas c on c.id = (e->>'cuenta_id')::uuid where c.tipo = 'datafono' limit 1;
    if bold is null then raise exception 'Hay comisión de Bold pero ningún pago con Bold.'; end if;
    update cuentas set saldo = saldo - v_comision where id = bold;
    insert into gastos (fecha, categoria, descripcion, monto, cuenta_id, venta_id)
    values (vfecha, 'Comisión Bold', 'Factura ' || v.numero, v_comision, bold, vid);
  end if;
  -- financieras: quedan por cobrar a la financiera
  for x in select * from jsonb_array_elements(coalesce(p->'financieras','[]')) loop
    continue when coalesce((x->>'monto')::numeric,0) = 0;
    insert into por_cobrar (persona, concepto, tipo, monto, saldo, fecha_pago, venta_id)
    values (coalesce(nullif(x->>'nombre',''),'Financiera'), format('Factura %s · %s', v.numero, p->>'cliente'), 'financiera',
      (x->>'monto')::numeric, (x->>'monto')::numeric, nullif(x->>'fecha','')::date, vid);
    pagado := pagado + (x->>'monto')::numeric;
  end loop;
  -- equipos recibidos en parte de pago
  for x in select * from jsonb_array_elements(coalesce(p->'partes','[]')) loop
    insert into inventario (seccion, modelo, capacidad, costo, bateria, nota, fecha_ingreso, fecha_esperada, destino, persona, venta_id)
    values (case when coalesce((x->>'recibido')::boolean, true) then 'usado' else 'lote' end,
      x->>'modelo', coalesce(x->>'capacidad',''), coalesce((x->>'valor')::numeric,0), coalesce(x->>'bateria',''),
      format('Parte de pago factura %s (%s)', v.numero, p->>'cliente'), vfecha,
      case when coalesce((x->>'recibido')::boolean, true) then null else nullif(x->>'fecha_llega','')::date end,
      'usado', coalesce(p->>'cliente',''), vid)
    returning id into nid;
    insert into inventario_colores (item_id, color, cantidad, imeis)
    values (nid, coalesce(x->>'color',''), 1, case when coalesce(x->>'imei','') <> '' then array[x->>'imei'] else '{}' end);
    pagado := pagado + coalesce((x->>'valor')::numeric,0);
  end loop;
  pend := v_total - pagado;
  if pend < 0 then raise exception 'Los pagos (%) suman más que el total de la venta (%).', pagado, v_total; end if;
  -- lo pendiente queda por cobrar al cliente (con cuotas opcionales)
  if pend > 0 then
    saldo_cli := pend - abonos_previos;
    if saldo_cli < 0 then raise exception 'El cliente ya abonó % y el nuevo saldo pendiente es %. Revisa los pagos.', abonos_previos, pend; end if;
    insert into por_cobrar (persona, telefono, cedula, concepto, tipo, monto, saldo, fecha_pago, venta_id)
    values (coalesce(nullif(p->>'cliente',''),'Cliente sin nombre'), coalesce(p->>'telefono',''), coalesce(p->>'cedula',''),
      'Factura ' || v.numero, 'cliente', pend, saldo_cli, nullif(p->>'pendiente_fecha','')::date, vid)
    returning id into nid;
    for q in select * from jsonb_array_elements(coalesce(p->'cuotas','[]')) loop
      n := n + 1;
      insert into cuotas (cobro_id, numero, fecha, monto) values (nid, n, (q->>'fecha')::date, (q->>'monto')::numeric);
    end loop;
    if n > 0 then
      update por_cobrar set fecha_pago = (select min(fecha) from cuotas where cobro_id = nid) where id = nid;
    end if;
  elsif abonos_previos > 0 then
    raise exception 'El cliente ya había abonado % a esta factura y la corrección la deja sin saldo pendiente.', abonos_previos;
  end if;
  update ventas set fecha = vfecha, cliente = coalesce(p->>'cliente',''), cedula = coalesce(p->>'cedula',''),
    telefono = coalesce(p->>'telefono',''), tipo_cliente = coalesce(nullif(p->>'tipo_cliente',''),'detal'),
    origen = coalesce(p->>'origen',''), nota = coalesce(p->>'nota',''), total = v_total, costo = v_costo,
    ganancia = v_total - v_costo, comision_bold = v_comision, pagos = v_pagos,
    financieras = coalesce(p->'financieras','[]'), partes = coalesce(p->'partes','[]'),
    pendiente = pend, pendiente_fecha = nullif(p->>'pendiente_fecha','')::date,
    faltan_datos = (coalesce(p->>'cedula','') = '' or coalesce(p->>'telefono','') = '')
  where id = vid returning * into v;
  return v;
end $$;

-- Guardar venta nueva o corregir una existente (mismo número)
create or replace function guardar_venta(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare vid uuid := nullif(p->>'id','')::uuid; num int; v ventas; abonos numeric := 0; nom text; resumen text;
begin
  select string_agg(format('%s%s', coalesce(x->>'nombre', '?'), case when coalesce((x->>'cantidad')::int,1) > 1 then ' x' || (x->>'cantidad') else '' end), ', ')
    into resumen from jsonb_array_elements(coalesce(p->'items','[]')) x;
  if vid is null then
    select siguiente_factura into num from config where id = 1;
    perform _iniciar(p_version, 'venta', format('Venta factura %s a %s: %s · %s', lpad(num::text, 4, '0'),
      coalesce(nullif(p->>'cliente',''),'sin nombre'), resumen, (select sum((x->>'precio')::numeric * coalesce((x->>'cantidad')::int,1)) from jsonb_array_elements(p->'items') x)));
    select nombre into nom from perfiles where user_id = auth.uid();
    update config set siguiente_factura = siguiente_factura + 1 where id = 1;
    insert into ventas (numero, fecha, usuario) values (num, coalesce(nullif(p->>'fecha','')::date, hoy()), nom) returning id into vid;
  else
    select numero into num from ventas where id = vid;
    if num is null then raise exception 'La factura ya no existe.'; end if;
    perform _iniciar(p_version, 'venta_correccion', format('Corrigió factura %s: %s', lpad(num::text, 4, '0'), resumen));
    abonos := _revertir_venta(vid, false);
    update ventas set editada = now() where id = vid;
  end if;
  v := _aplicar_venta(vid, p, abonos);
  return _terminar() || jsonb_build_object('venta_id', vid, 'numero', v.numero);
end $$;

-- Anular: devuelve equipo, plata y deuda a como estaban. La factura conserva su número.
create or replace function anular_venta(p_version bigint, p_id uuid, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v ventas; abonos numeric;
begin
  select * into v from ventas where id = p_id;
  if v.id is null then raise exception 'La factura ya no existe.'; end if;
  perform _iniciar(p_version, 'venta_anulada', format('Anuló factura %s de %s (%s)%s', lpad(v.numero::text,4,'0'), v.cliente, v.total,
    case when coalesce(p_motivo,'') <> '' then ' · ' || p_motivo else '' end));
  abonos := _revertir_venta(p_id, true);
  if abonos > 0 then
    insert into deudas (acreedor, concepto, tipo, monto, saldo, nota)
    values (coalesce(nullif(v.cliente,''),'Cliente'), format('Devolver abonos de factura anulada %s', lpad(v.numero::text,4,'0')),
      'otro', abonos, abonos, 'Creada al anular la factura');
  end if;
  update ventas set estado = 'anulada', anulada_motivo = coalesce(p_motivo,'') where id = p_id;
  return _terminar() || jsonb_build_object('abonos_a_devolver', abonos);
end $$;

-- Completar datos del cliente (cédula/teléfono) sin tocar lo demás
create or replace function completar_datos_venta(p_version bigint, p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v ventas;
begin
  select * into v from ventas where id = p_id;
  if v.id is null then raise exception 'La factura ya no existe.'; end if;
  perform _iniciar(p_version, 'venta_datos', format('Completó datos de factura %s', lpad(v.numero::text,4,'0')));
  update ventas set cliente = coalesce(nullif(p->>'cliente',''), cliente), cedula = coalesce(p->>'cedula', cedula),
    telefono = coalesce(p->>'telefono', telefono), origen = coalesce(p->>'origen', origen) where id = p_id returning * into v;
  update ventas set faltan_datos = (cedula = '' or telefono = '') where id = p_id;
  update por_cobrar set cedula = v.cedula, telefono = v.telefono, persona = v.cliente where venta_id = p_id and tipo = 'cliente';
  return _terminar();
end $$;

-- Devolución o garantía de un equipo de una venta.
-- p: {venta_item_id, tipo: devolucion|garantia, monto (reembolso), cuenta_id, seccion_regreso,
--     reemplazo: {color_id, imei} (garantía con cambio), descripcion}
create or replace function registrar_devolucion(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare vi venta_items; v ventas; v_monto numeric := coalesce((p->>'monto')::numeric,0); r por_cobrar; resto numeric;
  v_tipo text := p->>'tipo'; rep inventario; nid uuid; desc_ text;
begin
  select * into vi from venta_items where id = (p->>'venta_item_id')::uuid;
  if vi.id is null then raise exception 'El equipo de la factura ya no existe.'; end if;
  if vi.devuelto then raise exception 'Ese equipo ya fue devuelto.'; end if;
  select * into v from ventas where id = vi.venta_id;
  if v.estado = 'anulada' then raise exception 'La factura está anulada.'; end if;
  desc_ := format('%s de %s %s %s (factura %s, %s)', case when v_tipo = 'devolucion' then 'Devolución' else 'Garantía' end,
    vi.modelo, vi.capacidad, vi.color, lpad(v.numero::text,4,'0'), v.cliente);
  perform _iniciar(p_version, v_tipo, desc_ || case when v_monto > 0 then ' · reembolso ' || v_monto else '' end);
  if v_tipo = 'devolucion' then
    -- el equipo vuelve al inventario y la venta lo marca como devuelto
    perform _devolver_inventario(vi, coalesce(nullif(p->>'seccion_regreso',''), vi.seccion));
    update venta_items set devuelto = true where id = vi.id;
    -- reembolso: primero baja lo que el cliente debe de esa factura, el resto sale de la cuenta elegida
    resto := v_monto;
    for r in select * from por_cobrar pc where pc.venta_id = v.id and pc.tipo = 'cliente' and pc.saldo > 0 loop
      exit when resto <= 0;
      update por_cobrar set saldo = saldo - least(saldo, resto), monto = monto - least(saldo, resto) where id = r.id;
      resto := resto - least(r.saldo, resto);
    end loop;
    if resto > 0 then
      if nullif(p->>'cuenta_id','') is null then raise exception 'Elige de qué cuenta sale el reembolso.'; end if;
      update cuentas set saldo = saldo - resto where id = (p->>'cuenta_id')::uuid;
    end if;
  else
    -- garantía: el equipo dañado entra a Garantías; si se le da otro, sale del inventario
    insert into inventario (seccion, modelo, capacidad, costo, proveedor, persona, nota, fecha_ingreso)
    values ('garantia', vi.modelo, vi.capacidad,
      case when p ? 'reemplazo' and p->'reemplazo' is not null and p->'reemplazo' <> 'null'::jsonb then vi.costo else 0 end,
      vi.proveedor, v.cliente, coalesce(p->>'descripcion','') || format(' · factura %s', lpad(v.numero::text,4,'0')), hoy())
    returning id into nid;
    insert into inventario_colores (item_id, color, cantidad, imeis)
    values (nid, vi.color, 1, case when vi.imei <> '' then array[vi.imei] else '{}' end);
    if p ? 'reemplazo' and p->'reemplazo' is not null and p->'reemplazo' <> 'null'::jsonb then
      rep := _sacar_inventario((p->'reemplazo'->>'color_id')::uuid, 1, p->'reemplazo'->>'imei');
    end if;
  end if;
  insert into devoluciones (venta_id, venta_item_id, tipo, fecha, monto, cuenta_id, descripcion)
  values (v.id, vi.id, v_tipo, hoy(), v_monto, nullif(p->>'cuenta_id','')::uuid, coalesce(p->>'descripcion',''));
  return _terminar();
end $$;

-- Avisos antes de guardar (no bloquean)
create or replace function revisar_venta(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare x jsonb; av jsonb := '[]'; vid uuid := nullif(p->>'id','')::uuid; c inventario_colores; i inventario; d record; ced text := coalesce(p->>'cedula',''); cli text := lower(trim(coalesce(p->>'cliente','')));
begin
  if not es_usuario() then raise exception 'NO_AUTORIZADO: tu usuario no tiene permiso.'; end if;
  for x in select * from jsonb_array_elements(coalesce(p->'items','[]')) loop
    select * into c from inventario_colores where id = (x->>'color_id')::uuid;
    select * into i from inventario where id = c.item_id;
    if i.seccion in ('nuevo','usado') then
      if coalesce(x->>'imei','') = '' then av := av || to_jsonb(format('Falta el IMEI de %s %s %s.', i.modelo, i.capacidad, c.color));
      else
        if exists (select 1 from venta_items vi join ventas v on v.id = vi.venta_id
                   where vi.imei = x->>'imei' and not vi.devuelto and v.estado = 'activa' and (vid is null or v.id <> vid)) then
          av := av || to_jsonb(format('El IMEI %s ya aparece vendido en otra factura.', x->>'imei'));
        end if;
      end if;
    end if;
    if (x->>'precio')::numeric < i.costo then
      av := av || to_jsonb(format('%s %s se vende por debajo del costo (costo %s, precio %s).', i.modelo, i.capacidad, i.costo, x->>'precio'));
    end if;
  end loop;
  for d in select persona, saldo, fecha_pago from por_cobrar
           where saldo > 0 and fecha_pago < hoy() and tipo = 'cliente' and (vid is null or venta_id is distinct from vid)
             and ((ced <> '' and cedula = ced) or (cli <> '' and lower(trim(persona)) = cli)) loop
    av := av || to_jsonb(format('%s tiene una deuda vencida de %s desde el %s.', d.persona, d.saldo, to_char(d.fecha_pago, 'DD/MM/YYYY')));
  end loop;
  return av;
end $$;

-- Datos para la app: clientes conocidos (para autocompletar)
create or replace function clientes_conocidos() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(c), '[]') from (
    select distinct on (lower(cliente)) cliente, cedula, telefono, origen
    from ventas where cliente <> '' and es_usuario() order by lower(cliente), creado desc) c;
$$;

-- estado(): agrega gastos del mes no hace falta aún; mantener firma
grant select on ventas, venta_items, gastos, devoluciones to authenticated;
revoke insert, update, delete, truncate on ventas, venta_items, gastos, devoluciones from anon, authenticated;
revoke all on ventas, venta_items, gastos, devoluciones from anon;
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function estado(), es_usuario(),
  guardar_config(bigint,jsonb), fijar_saldo_cuenta(bigint,uuid,numeric), fijar_saldos(bigint,jsonb), guardar_item(bigint,jsonb),
  borrar_item(bigint,uuid), guardar_entrega(bigint,jsonb), borrar_entrega(bigint,uuid),
  guardar_cobro(bigint,jsonb), borrar_cobro(bigint,uuid), registrar_cobro(bigint,uuid,uuid,numeric,text),
  guardar_deuda(bigint,jsonb), borrar_deuda(bigint,uuid), deshacer_ultimo(bigint),
  guardar_venta(bigint,jsonb), anular_venta(bigint,uuid,text), completar_datos_venta(bigint,uuid,jsonb),
  registrar_devolucion(bigint,jsonb), revisar_venta(jsonb), clientes_conocidos()
to authenticated;
