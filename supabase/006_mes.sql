-- =====================================================================
-- Etapa 5 · Mes: resumen mensual y compromisos fijos
-- =====================================================================
create table if not exists compromisos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  tipo text not null default 'gasto' check (tipo in ('gasto','deuda')),
  categoria text not null default '',       -- si es gasto
  deuda_id uuid,                            -- si es abono a una deuda (crédito)
  monto numeric not null check (monto > 0),
  dia int not null check (dia between 1 and 31),
  cuotas_total int check (cuotas_total is null or cuotas_total > 0),
  cuotas_pagadas int not null default 0,
  cuenta_id uuid references cuentas(id),    -- cuenta habitual de pago
  activo boolean not null default true,
  creado timestamptz not null default now()
);
create table if not exists compromiso_pagos (
  id uuid primary key default gen_random_uuid(),
  compromiso_id uuid not null references compromisos(id) deferrable initially immediate,
  mes text not null,                        -- 'AAAA-MM'
  fecha date not null,
  monto numeric not null,
  cuenta_id uuid references cuentas(id),
  creado timestamptz not null default now(),
  unique (compromiso_id, mes)
);
do $$
declare t text;
begin
  foreach t in array array['compromisos','compromiso_pagos'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists leer on %I', t);
    execute format('create policy leer on %I for select to authenticated using (es_usuario())', t);
    execute format('drop trigger if exists log_%1$s on %1$I', t);
    execute format('create trigger log_%1$s after insert or update or delete on %1$I for each row execute function _log_cambio()', t);
    execute format('grant select on %I to authenticated', t);
    execute format('revoke insert, update, delete, truncate on %I from anon, authenticated', t);
    execute format('revoke all on %I from anon', t);
  end loop;
end $$;

create or replace function guardar_compromiso(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare vid uuid := nullif(p->>'id','')::uuid; t text := coalesce(nullif(p->>'tipo',''),'gasto');
begin
  if coalesce(trim(p->>'nombre'),'') = '' then raise exception 'Escribe el nombre del compromiso.'; end if;
  if t = 'gasto' and coalesce(trim(p->>'categoria'),'') = '' then raise exception 'Elige la categoría del gasto.'; end if;
  if t = 'deuda' and nullif(p->>'deuda_id','') is null then raise exception 'Elige la deuda a la que se abona.'; end if;
  perform _monto((p->>'monto')::numeric);
  perform _iniciar(p_version, 'compromiso', format('%s compromiso fijo: %s · %s el día %s',
    case when vid is null then 'Nuevo' else 'Editó' end, p->>'nombre', p->>'monto', p->>'dia'));
  if t = 'gasto' and not exists (select 1 from categorias_gasto where lower(nombre) = lower(trim(p->>'categoria'))) then
    insert into categorias_gasto (nombre, orden) values (trim(p->>'categoria'), 50);
  end if;
  if vid is null then
    insert into compromisos (nombre, tipo, categoria, deuda_id, monto, dia, cuotas_total, cuotas_pagadas, cuenta_id)
    values (trim(p->>'nombre'), t, coalesce(trim(p->>'categoria'),''), nullif(p->>'deuda_id','')::uuid, (p->>'monto')::numeric,
      (p->>'dia')::int, nullif(p->>'cuotas_total','')::int, coalesce(nullif(p->>'cuotas_pagadas','')::int, 0), nullif(p->>'cuenta_id','')::uuid);
  else
    update compromisos set nombre = trim(p->>'nombre'), tipo = t, categoria = coalesce(trim(p->>'categoria'),''),
      deuda_id = nullif(p->>'deuda_id','')::uuid, monto = (p->>'monto')::numeric, dia = (p->>'dia')::int,
      cuotas_total = nullif(p->>'cuotas_total','')::int, cuotas_pagadas = coalesce(nullif(p->>'cuotas_pagadas','')::int, cuotas_pagadas),
      cuenta_id = nullif(p->>'cuenta_id','')::uuid where id = vid;
    if not found then raise exception 'El compromiso ya no existe.'; end if;
  end if;
  return _terminar();
end $$;

create or replace function quitar_compromiso(p_version bigint, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k compromisos;
begin
  select * into k from compromisos where id = p_id;
  if k.id is null then raise exception 'El compromiso ya no existe.'; end if;
  perform _iniciar(p_version, 'compromiso', format('Quitó compromiso fijo: %s', k.nombre));
  update compromisos set activo = false where id = p_id;
  return _terminar();
end $$;

-- Pagar el compromiso de un mes: sale la plata y queda como gasto (o abono a la deuda)
create or replace function pagar_compromiso(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k compromisos; c cuentas := _cuenta((p->>'cuenta_id')::uuid); m numeric := _monto((p->>'monto')::numeric);
  v_mes text := coalesce(nullif(p->>'mes',''), to_char(hoy(), 'YYYY-MM')); d deudas; f date := coalesce(nullif(p->>'fecha','')::date, hoy());
begin
  select * into k from compromisos where id = (p->>'compromiso_id')::uuid;
  if k.id is null then raise exception 'El compromiso ya no existe.'; end if;
  if exists (select 1 from compromiso_pagos where compromiso_id = k.id and compromiso_pagos.mes = v_mes) then
    raise exception '% ya está pagado en %.', k.nombre, v_mes;
  end if;
  perform _iniciar(p_version, 'compromiso_pago', format('Pagó %s (%s): %s desde %s', k.nombre, v_mes, m, c.nombre));
  update cuentas set saldo = saldo - m where id = c.id;
  if k.tipo = 'deuda' then
    select * into d from deudas where id = k.deuda_id;
    if d.id is null then raise exception 'La deuda de % ya no existe.', k.nombre; end if;
    if m > d.saldo then raise exception 'El pago (%) es mayor que lo que queda de la deuda (%).', m, d.saldo; end if;
    update deudas set saldo = saldo - m where id = d.id;
  else
    insert into gastos (fecha, categoria, descripcion, monto, cuenta_id) values (f, k.categoria, k.nombre || ' · ' || v_mes, m, c.id);
  end if;
  insert into compromiso_pagos (compromiso_id, mes, fecha, monto, cuenta_id) values (k.id, v_mes, f, m, c.id);
  update compromisos set cuotas_pagadas = cuotas_pagadas + 1 where id = k.id;
  return _terminar();
end $$;

-- Resumen de un mes ('AAAA-MM') y del mes anterior, para comparar
create or replace function _resumen_mes(p_mes text) returns jsonb
language sql stable security definer set search_path = public as $$
  with r as (select to_date(p_mes || '-01', 'YYYY-MM-DD') ini),
  vi as (
    select vi.*, v.id vid from venta_items vi join ventas v on v.id = vi.venta_id, r
    where v.estado = 'activa' and not vi.devuelto and v.fecha >= r.ini and v.fecha < (r.ini + interval '1 month')
  ),
  g as (select categoria, sum(monto) total from gastos, r where fecha >= r.ini and fecha < (r.ini + interval '1 month') group by categoria),
  oi as (select coalesce(sum(monto),0) total from otros_ingresos, r where fecha >= r.ini and fecha < (r.ini + interval '1 month'))
  select jsonb_build_object(
    'mes', p_mes,
    'ventas', coalesce((select sum(precio * cantidad) from vi), 0),
    'facturas', (select count(distinct vid) from vi),
    'equipos', coalesce((select sum(cantidad) from vi where seccion in ('nuevo','usado')), 0),
    'accesorios', coalesce((select sum(cantidad) from vi where seccion = 'accesorio'), 0),
    'ganancia_bruta', coalesce((select sum((precio - costo) * cantidad) from vi), 0),
    'gastos', coalesce((select sum(total) from g), 0),
    'otros_ingresos', (select total from oi),
    'ganancia_neta', coalesce((select sum((precio - costo) * cantidad) from vi), 0) - coalesce((select sum(total) from g), 0) + (select total from oi),
    'gastos_categoria', coalesce((select jsonb_agg(jsonb_build_object('categoria', categoria, 'total', total) order by total desc) from g), '[]')
  );
$$;

create or replace function resumen_mes(p_mes text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ant text := to_char(to_date(p_mes || '-01', 'YYYY-MM-DD') - interval '1 month', 'YYYY-MM');
begin
  if not es_usuario() then raise exception 'NO_AUTORIZADO: tu usuario no tiene permiso.'; end if;
  return jsonb_build_object(
    'actual', _resumen_mes(p_mes),
    'anterior', _resumen_mes(ant),
    'compromisos', coalesce((select jsonb_agg(to_jsonb(k) || jsonb_build_object(
        'pago', (select to_jsonb(cp) from compromiso_pagos cp where cp.compromiso_id = k.id and cp.mes = p_mes),
        'deuda', (select jsonb_build_object('acreedor', d.acreedor, 'saldo', d.saldo) from deudas d where d.id = k.deuda_id))
      order by k.dia) from compromisos k where k.activo or exists (select 1 from compromiso_pagos cp where cp.compromiso_id = k.id and cp.mes = p_mes)), '[]')
  );
end $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function estado(), es_usuario(),
  guardar_config(bigint,jsonb), fijar_saldo_cuenta(bigint,uuid,numeric), fijar_saldos(bigint,jsonb), guardar_item(bigint,jsonb),
  borrar_item(bigint,uuid), guardar_entrega(bigint,jsonb), borrar_entrega(bigint,uuid),
  guardar_cobro(bigint,jsonb), borrar_cobro(bigint,uuid), registrar_cobro(bigint,uuid,uuid,numeric,text),
  guardar_deuda(bigint,jsonb), borrar_deuda(bigint,uuid), deshacer_ultimo(bigint),
  guardar_venta(bigint,jsonb), anular_venta(bigint,uuid,text), completar_datos_venta(bigint,uuid,jsonb),
  registrar_devolucion(bigint,jsonb), revisar_venta(jsonb), clientes_conocidos(),
  registrar_compra(bigint,jsonb), recibir_lote(bigint,jsonb), proveedores_conocidos(),
  pagar_deuda(bigint,jsonb), recibir_prestamo(bigint,jsonb), prestar_plata(bigint,jsonb), trasladar(bigint,jsonb),
  cruzar_cuentas(bigint,jsonb), registrar_gasto(bigint,jsonb), registrar_ingreso(bigint,jsonb),
  movimientos_cuenta(uuid,date), ajustar_cuenta(bigint,jsonb),
  guardar_compromiso(bigint,jsonb), quitar_compromiso(bigint,uuid), pagar_compromiso(bigint,jsonb), resumen_mes(text)
to authenticated;
