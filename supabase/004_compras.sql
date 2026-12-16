-- =====================================================================
-- Etapa 3 · Compras y recepción de lotes
-- =====================================================================
alter table inventario add column if not exists compra_id uuid;
alter table deudas add column if not exists compra_id uuid;

create table if not exists compras (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  creado timestamptz not null default now(),
  proveedor text not null default '',
  total numeric not null default 0,
  pagos jsonb not null default '[]',
  pendiente numeric not null default 0,
  envio numeric not null default 0,
  recibida boolean not null default true,
  nota text not null default '',
  usuario text not null default ''
);
alter table compras enable row level security;
drop policy if exists leer on compras;
create policy leer on compras for select to authenticated using (es_usuario());
drop trigger if exists log_compras on compras;
create trigger log_compras after insert or update or delete on compras for each row execute function _log_cambio();
grant select on compras to authenticated;
revoke insert, update, delete, truncate on compras from anon, authenticated;

-- Reparte el envío: en partes iguales entre los celulares (nuevo/usado); si no hay, entre todas las unidades.
create or replace function _repartir_envio(p_items uuid[], p_envio numeric) returns void
language plpgsql security definer set search_path = public as $$
declare und_cel int; und_tot int; parte numeric;
begin
  if coalesce(p_envio,0) <= 0 or p_items is null then return; end if;
  select coalesce(sum(c.cantidad) filter (where coalesce(nullif(i.destino,''), i.seccion) in ('nuevo','usado') and i.seccion <> 'accesorio'), 0),
         coalesce(sum(c.cantidad), 0)
    into und_cel, und_tot
    from inventario i join inventario_colores c on c.item_id = i.id where i.id = any(p_items);
  if und_tot = 0 then raise exception 'No hay unidades para repartir el envío.'; end if;
  if und_cel > 0 then
    parte := round(p_envio / und_cel, 2);
    update inventario set costo = costo + parte where id = any(p_items)
      and coalesce(nullif(destino,''), seccion) in ('nuevo','usado') and seccion <> 'accesorio';
  else
    parte := round(p_envio / und_tot, 2);
    update inventario set costo = costo + parte where id = any(p_items);
  end if;
end $$;

-- Pago del envío: desde una cuenta, o queda como deuda
create or replace function _pagar_envio(p jsonb, p_desc text) returns numeric
language plpgsql security definer set search_path = public as $$
declare e numeric := coalesce((p->>'envio')::numeric, 0);
begin
  if e <= 0 then return 0; end if;
  if nullif(p->>'envio_cuenta_id','') is not null then
    update cuentas set saldo = saldo - e where id = (p->>'envio_cuenta_id')::uuid;
    if not found then raise exception 'La cuenta del envío no existe.'; end if;
  else
    insert into deudas (acreedor, concepto, tipo, monto, saldo, fecha_pago)
    values (coalesce(nullif(p->>'envio_acreedor',''), 'Envío'), 'Envío · ' || p_desc, 'proveedor', e, e, nullif(p->>'envio_fecha','')::date);
  end if;
  return e;
end $$;

-- Registrar una compra.
-- p: {fecha, proveedor, llego (bool), fecha_esperada, nota,
--     items:[{seccion: nuevo|usado|accesorio, modelo, capacidad, costo, bateria, colores:[{color, cantidad, imeis:[]}]}],
--     pagos:[{cuenta_id, monto}], deuda_fecha,
--     envio, envio_cuenta_id | envio_acreedor, envio_fecha}
create or replace function registrar_compra(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cid uuid; x jsonb; c jsonb; iid uuid; ids uuid[] := '{}'; total numeric := 0; pagado numeric := 0; nom text;
  llego boolean := coalesce((p->>'llego')::boolean, true); vfecha date := coalesce(nullif(p->>'fecha','')::date, hoy());
  prov text := coalesce(nullif(trim(p->>'proveedor'),''), 'Proveedor'); und int := 0; resumen text; pend numeric; e numeric := 0;
begin
  if jsonb_array_length(coalesce(p->'items','[]')) = 0 then raise exception 'Agrega al menos un equipo o accesorio.'; end if;
  select coalesce(sum((j->>'costo')::numeric * (select coalesce(sum((k->>'cantidad')::int),0) from jsonb_array_elements(j->'colores') k)),0),
         coalesce(sum((select coalesce(sum((k->>'cantidad')::int),0) from jsonb_array_elements(j->'colores') k)),0),
         string_agg(trim((j->>'modelo') || ' ' || coalesce(j->>'capacidad','')), ', ')
    into total, und, resumen from jsonb_array_elements(p->'items') j;
  if und = 0 then raise exception 'La compra no tiene unidades.'; end if;
  perform _iniciar(p_version, 'compra', format('Compra a %s: %s (%s und) · %s%s', prov, resumen, und, total,
    case when llego then '' else ' · en camino' end));
  select nombre into nom from perfiles where user_id = auth.uid();
  insert into compras (fecha, proveedor, total, recibida, nota, usuario) values (vfecha, prov, total, llego, coalesce(p->>'nota',''), nom)
    returning id into cid;
  -- mercancía
  for x in select * from jsonb_array_elements(p->'items') loop
    if coalesce(x->>'seccion','') not in ('nuevo','usado','accesorio') then raise exception 'Sección no válida para %.', x->>'modelo'; end if;
    if (x->>'costo') is null or (x->>'costo')::numeric < 0 then raise exception 'Falta el costo de %.', x->>'modelo'; end if;
    insert into inventario (seccion, modelo, capacidad, costo, proveedor, bateria, nota, fecha_ingreso, fecha_esperada, destino, compra_id)
    values (case when llego then x->>'seccion' else 'lote' end, x->>'modelo', coalesce(x->>'capacidad',''), (x->>'costo')::numeric,
      prov, coalesce(x->>'bateria',''), coalesce(x->>'nota',''), vfecha,
      case when llego then null else nullif(p->>'fecha_esperada','')::date end, case when llego then '' else x->>'seccion' end, cid)
    returning id into iid;
    ids := ids || iid;
    for c in select * from jsonb_array_elements(x->'colores') loop
      continue when coalesce((c->>'cantidad')::int,0) = 0;
      insert into inventario_colores (item_id, color, cantidad, imeis)
      values (iid, coalesce(c->>'color',''), (c->>'cantidad')::int, coalesce(array(select jsonb_array_elements_text(c->'imeis')), '{}'));
    end loop;
  end loop;
  -- pagos
  for x in select * from jsonb_array_elements(coalesce(p->'pagos','[]')) loop
    continue when coalesce((x->>'monto')::numeric,0) = 0;
    update cuentas set saldo = saldo - (x->>'monto')::numeric where id = (x->>'cuenta_id')::uuid;
    if not found then raise exception 'Una de las cuentas de pago no existe.'; end if;
    pagado := pagado + (x->>'monto')::numeric;
  end loop;
  pend := total - pagado;
  if pend < 0 then raise exception 'Pagaste (%) más que el total de la compra (%).', pagado, total; end if;
  if pend > 0 then
    insert into deudas (acreedor, concepto, tipo, monto, saldo, fecha_pago, compra_id)
    values (prov, format('Compra %s · %s', to_char(vfecha,'DD/MM'), resumen), 'proveedor', pend, pend, nullif(p->>'deuda_fecha','')::date, cid);
  end if;
  -- envío (solo si ya llegó; si no, se carga al recibir)
  if llego then
    e := _pagar_envio(p, format('compra a %s', prov));
    perform _repartir_envio(ids, e);
  end if;
  update compras set pagos = (select coalesce(jsonb_agg(jsonb_build_object('cuenta_id', j->>'cuenta_id',
      'cuenta', (select nombre from cuentas where id = (j->>'cuenta_id')::uuid), 'monto', (j->>'monto')::numeric)), '[]')
      from jsonb_array_elements(coalesce(p->'pagos','[]')) j where coalesce((j->>'monto')::numeric,0) > 0),
    pendiente = pend, envio = e where id = cid;
  return _terminar() || jsonb_build_object('compra_id', cid);
end $$;

-- Recibir mercancía que estaba en "otros lotes".
-- p: {items:[{id, colores:[{id, cantidad, imeis:[]}]}], envio, envio_cuenta_id | envio_acreedor, envio_fecha}
-- Si llega menos de lo esperado, lo que no llegó queda en otros lotes.
create or replace function recibir_lote(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; c jsonb; i inventario; col inventario_colores; ids uuid[] := '{}'; nid uuid; e numeric; resumen text; und int := 0; llega int;
begin
  if jsonb_array_length(coalesce(p->'items','[]')) = 0 then raise exception 'Elige qué llegó.'; end if;
  select string_agg(trim(iv.modelo || ' ' || iv.capacidad), ', ') into resumen
    from jsonb_array_elements(p->'items') j join inventario iv on iv.id = (j->>'id')::uuid;
  perform _iniciar(p_version, 'recepcion', format('Recibió lote: %s%s', coalesce(resumen,'?'),
    case when coalesce((p->>'envio')::numeric,0) > 0 then ' · envío ' || (p->>'envio') else '' end));
  for x in select * from jsonb_array_elements(p->'items') loop
    select * into i from inventario where id = (x->>'id')::uuid for update;
    if i.id is null or i.seccion <> 'lote' then raise exception 'Uno de los equipos ya no está en otros lotes; recarga la lista.'; end if;
    -- si llegan todas las unidades, se mueve el ítem; si llegan menos, se separa lo que llegó
    if not (x ? 'colores') or not exists (
      select 1 from inventario_colores ic
      where ic.item_id = i.id and coalesce((select (cc->>'cantidad')::int from jsonb_array_elements(x->'colores') cc
                                            where (cc->>'id')::uuid = ic.id), 0) <> ic.cantidad) then
      update inventario set seccion = coalesce(nullif(destino,''),'nuevo'), destino = '', fecha_esperada = null, fecha_ingreso = hoy()
        where id = i.id;
      for c in select * from jsonb_array_elements(coalesce(x->'colores','[]')) loop
        if c ? 'imeis' then update inventario_colores set imeis = coalesce(array(select jsonb_array_elements_text(c->'imeis')), '{}') where id = (c->>'id')::uuid; end if;
      end loop;
      ids := ids || i.id;
      select und + coalesce(sum(cantidad),0) into und from inventario_colores where item_id = i.id;
    else
      insert into inventario (seccion, modelo, capacidad, costo, proveedor, bateria, nota, fecha_ingreso, persona, venta_id, compra_id)
      values (coalesce(nullif(i.destino,''),'nuevo'), i.modelo, i.capacidad, i.costo, i.proveedor, i.bateria, i.nota, hoy(), i.persona, i.venta_id, i.compra_id)
      returning id into nid;
      for c in select * from jsonb_array_elements(x->'colores') loop
        llega := coalesce((c->>'cantidad')::int, 0);
        continue when llega <= 0;
        select * into col from inventario_colores where id = (c->>'id')::uuid and item_id = i.id for update;
        if col.id is null then raise exception 'Un color del lote ya no existe; recarga la lista.'; end if;
        if llega > col.cantidad then raise exception 'Llegaron más unidades (%) de las que se esperaban (%) en % %.', llega, col.cantidad, i.modelo, col.color; end if;
        insert into inventario_colores (item_id, color, cantidad, imeis)
        values (nid, col.color, llega, coalesce(array(select jsonb_array_elements_text(c->'imeis')), '{}'));
        if llega = col.cantidad then delete from inventario_colores where id = col.id;
        else update inventario_colores set cantidad = cantidad - llega where id = col.id; end if;
        und := und + llega;
      end loop;
      if not exists (select 1 from inventario_colores where item_id = i.id) then delete from inventario where id = i.id; end if;
      ids := ids || nid;
    end if;
  end loop;
  if und = 0 then raise exception 'No marcaste ninguna unidad recibida.'; end if;
  e := _pagar_envio(p, 'recepción de lote');
  perform _repartir_envio(ids, e);
  update compras set recibida = true, envio = envio + e where id in (select compra_id from inventario where id = any(ids))
    and not exists (select 1 from inventario where compra_id = compras.id and seccion = 'lote');
  return _terminar();
end $$;

-- Proveedores conocidos (para autocompletar)
create or replace function proveedores_conocidos() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(distinct proveedor), '[]') from (
    select proveedor from compras where proveedor <> '' and es_usuario()
    union select proveedor from inventario where proveedor <> '' and es_usuario()
    union select acreedor from deudas where tipo = 'proveedor' and es_usuario()) s;
$$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function estado(), es_usuario(),
  guardar_config(bigint,jsonb), fijar_saldo_cuenta(bigint,uuid,numeric), fijar_saldos(bigint,jsonb), guardar_item(bigint,jsonb),
  borrar_item(bigint,uuid), guardar_entrega(bigint,jsonb), borrar_entrega(bigint,uuid),
  guardar_cobro(bigint,jsonb), borrar_cobro(bigint,uuid), registrar_cobro(bigint,uuid,uuid,numeric,text),
  guardar_deuda(bigint,jsonb), borrar_deuda(bigint,uuid), deshacer_ultimo(bigint),
  guardar_venta(bigint,jsonb), anular_venta(bigint,uuid,text), completar_datos_venta(bigint,uuid,jsonb),
  registrar_devolucion(bigint,jsonb), revisar_venta(jsonb), clientes_conocidos(),
  registrar_compra(bigint,jsonb), recibir_lote(bigint,jsonb), proveedores_conocidos()
to authenticated;
