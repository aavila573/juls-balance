-- =====================================================================
-- Etapa 4 · Botón "Más": deudas, préstamos, traslados, cruces, gastos,
-- otros ingresos y cuadre de caja. (Sin 4x1000, por decisión del dueño.)
-- =====================================================================
delete from categorias_gasto where nombre = '4x1000';

create table if not exists otros_ingresos (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  creado timestamptz not null default now(),
  descripcion text not null default '',
  monto numeric not null check (monto > 0),
  cuenta_id uuid references cuentas(id)
);
alter table otros_ingresos enable row level security;
drop policy if exists leer on otros_ingresos;
create policy leer on otros_ingresos for select to authenticated using (es_usuario());
drop trigger if exists log_otros_ingresos on otros_ingresos;
create trigger log_otros_ingresos after insert or update or delete on otros_ingresos for each row execute function _log_cambio();
grant select on otros_ingresos to authenticated;
revoke insert, update, delete, truncate on otros_ingresos from anon, authenticated;
revoke all on otros_ingresos from anon;

create or replace function _cuenta(p_id uuid) returns cuentas
language plpgsql security definer set search_path = public as $$
declare c cuentas;
begin
  select * into c from cuentas where id = p_id;
  if c.id is null then raise exception 'Elige una cuenta.'; end if;
  return c;
end $$;

create or replace function _monto(p numeric) returns numeric language plpgsql immutable as $$
begin
  if p is null or p <= 0 then raise exception 'El monto debe ser mayor que cero.'; end if;
  return p;
end $$;

-- Pagar (todo o parte de) una deuda desde una cuenta
create or replace function pagar_deuda(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d deudas; c cuentas; m numeric := _monto((p->>'monto')::numeric);
begin
  select * into d from deudas where id = (p->>'deuda_id')::uuid;
  if d.id is null then raise exception 'La deuda ya no existe.'; end if;
  if m > d.saldo then raise exception 'El pago (%) es mayor que la deuda (%).', m, d.saldo; end if;
  c := _cuenta((p->>'cuenta_id')::uuid);
  perform _iniciar(p_version, 'pago_deuda', format('Pagó a %s: %s desde %s%s', d.acreedor, m, c.nombre,
    case when coalesce(p->>'nota','') <> '' then ' · ' || (p->>'nota') else '' end));
  update cuentas set saldo = saldo - m where id = c.id;
  update deudas set saldo = saldo - m where id = d.id;
  return _terminar();
end $$;

-- Recibir un préstamo o un anticipo: entra plata y queda la deuda
create or replace function recibir_prestamo(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c cuentas; m numeric := _monto((p->>'monto')::numeric); t text := coalesce(nullif(p->>'tipo',''),'prestamo');
begin
  if coalesce(trim(p->>'acreedor'),'') = '' then raise exception 'Escribe de quién es la plata.'; end if;
  if t not in ('prestamo','anticipo') then raise exception 'Tipo no válido.'; end if;
  c := _cuenta((p->>'cuenta_id')::uuid);
  perform _iniciar(p_version, t, format('%s de %s: %s a %s', case when t = 'prestamo' then 'Préstamo recibido' else 'Anticipo recibido' end,
    p->>'acreedor', m, c.nombre));
  update cuentas set saldo = saldo + m where id = c.id;
  insert into deudas (acreedor, concepto, tipo, monto, saldo, fecha_pago, nota)
  values (trim(p->>'acreedor'), coalesce(nullif(p->>'concepto',''), case when t = 'prestamo' then 'Préstamo' else 'Anticipo' end), t, m, m,
    nullif(p->>'fecha_pago','')::date, coalesce(p->>'nota',''));
  return _terminar();
end $$;

-- Prestar plata: sale de una cuenta y queda por cobrar (con cuotas opcionales)
create or replace function prestar_plata(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c cuentas; m numeric := _monto((p->>'monto')::numeric); nid uuid; q jsonb; n int := 0;
begin
  if coalesce(trim(p->>'persona'),'') = '' then raise exception 'Escribe a quién le prestas.'; end if;
  c := _cuenta((p->>'cuenta_id')::uuid);
  perform _iniciar(p_version, 'prestamo_hecho', format('Prestó a %s: %s desde %s', p->>'persona', m, c.nombre));
  update cuentas set saldo = saldo - m where id = c.id;
  insert into por_cobrar (persona, telefono, concepto, tipo, monto, saldo, fecha_pago, nota)
  values (trim(p->>'persona'), coalesce(p->>'telefono',''), coalesce(nullif(p->>'concepto',''),'Préstamo'), 'prestamo', m, m,
    nullif(p->>'fecha_pago','')::date, coalesce(p->>'nota','')) returning id into nid;
  for q in select * from jsonb_array_elements(coalesce(p->'cuotas','[]')) loop
    n := n + 1;
    insert into cuotas (cobro_id, numero, fecha, monto) values (nid, n, (q->>'fecha')::date, (q->>'monto')::numeric);
  end loop;
  if n > 0 then update por_cobrar set fecha_pago = (select min(fecha) from cuotas where cobro_id = nid) where id = nid; end if;
  return _terminar();
end $$;

-- Traslado entre cuentas propias
create or replace function trasladar(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a cuentas := _cuenta((p->>'desde')::uuid); b cuentas := _cuenta((p->>'hacia')::uuid); m numeric := _monto((p->>'monto')::numeric);
begin
  if a.id = b.id then raise exception 'Elige dos cuentas distintas.'; end if;
  perform _iniciar(p_version, 'traslado', format('Traslado %s → %s: %s%s', a.nombre, b.nombre, m,
    case when coalesce(p->>'nota','') <> '' then ' · ' || (p->>'nota') else '' end));
  update cuentas set saldo = saldo - m where id = a.id;
  update cuentas set saldo = saldo + m where id = b.id;
  return _terminar();
end $$;

-- Cruce de cuentas: lo que alguien me debe se cruza con lo que yo le debo
create or replace function cruzar_cuentas(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r por_cobrar; d deudas; m numeric := _monto((p->>'monto')::numeric); resto numeric; q cuotas; aplica numeric;
begin
  select * into r from por_cobrar where id = (p->>'cobro_id')::uuid;
  select * into d from deudas where id = (p->>'deuda_id')::uuid;
  if r.id is null or d.id is null then raise exception 'La cuenta por cobrar o la deuda ya no existe.'; end if;
  if m > r.saldo or m > d.saldo then raise exception 'El cruce (%) no puede ser mayor que lo que te deben (%) ni que lo que debes (%).', m, r.saldo, d.saldo; end if;
  perform _iniciar(p_version, 'cruce', format('Cruce de cuentas: %s (me debía %s) con %s (le debía %s) por %s', r.persona, r.saldo, d.acreedor, d.saldo, m));
  update por_cobrar set saldo = saldo - m where id = r.id;
  update deudas set saldo = saldo - m where id = d.id;
  resto := m;
  for q in select * from cuotas where cobro_id = r.id and pagado < monto order by numero loop
    exit when resto <= 0;
    aplica := least(resto, q.monto - q.pagado);
    update cuotas set pagado = pagado + aplica where id = q.id;
    resto := resto - aplica;
  end loop;
  if exists (select 1 from cuotas where cobro_id = r.id) then
    update por_cobrar set fecha_pago = (select min(fecha) from cuotas where cobro_id = r.id and pagado < monto) where id = r.id;
  end if;
  return _terminar();
end $$;

-- Gasto del local
create or replace function registrar_gasto(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c cuentas := _cuenta((p->>'cuenta_id')::uuid); m numeric := _monto((p->>'monto')::numeric); cat text := trim(coalesce(p->>'categoria',''));
begin
  if cat = '' then raise exception 'Elige la categoría del gasto.'; end if;
  perform _iniciar(p_version, 'gasto', format('Gasto %s: %s desde %s%s', cat, m, c.nombre,
    case when coalesce(p->>'descripcion','') <> '' then ' · ' || (p->>'descripcion') else '' end));
  if not exists (select 1 from categorias_gasto where lower(nombre) = lower(cat)) then
    insert into categorias_gasto (nombre, orden) values (cat, 50);
  else
    select nombre into cat from categorias_gasto where lower(nombre) = lower(cat);
  end if;
  update cuentas set saldo = saldo - m where id = c.id;
  insert into gastos (fecha, categoria, descripcion, monto, cuenta_id)
  values (coalesce(nullif(p->>'fecha','')::date, hoy()), cat, coalesce(p->>'descripcion',''), m, c.id);
  return _terminar();
end $$;

-- Otro ingreso (no es venta)
create or replace function registrar_ingreso(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c cuentas := _cuenta((p->>'cuenta_id')::uuid); m numeric := _monto((p->>'monto')::numeric);
begin
  if coalesce(trim(p->>'descripcion'),'') = '' then raise exception 'Escribe de qué es el ingreso.'; end if;
  perform _iniciar(p_version, 'ingreso', format('Otro ingreso: %s · %s a %s', p->>'descripcion', m, c.nombre));
  update cuentas set saldo = saldo + m where id = c.id;
  insert into otros_ingresos (fecha, descripcion, monto, cuenta_id)
  values (coalesce(nullif(p->>'fecha','')::date, hoy()), trim(p->>'descripcion'), m, c.id);
  return _terminar();
end $$;

-- Movimientos de una cuenta (para el cuadre): sale del registro de cambios
create or replace function movimientos_cuenta(p_cuenta uuid, p_desde date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'creado' desc), '[]') from (
    select jsonb_build_object('creado', m.creado, 'fecha', m.fecha, 'descripcion', m.descripcion, 'usuario', m.usuario, 'marca', m.marca,
      'valor', (c.despues->>'saldo')::numeric - (c.antes->>'saldo')::numeric, 'saldo', (c.despues->>'saldo')::numeric) x
    from cambios c join movimientos m on m.id = c.mov_id
    where es_usuario() and c.tabla = 'cuentas' and c.pk = p_cuenta and not m.deshecho and m.fecha >= p_desde
      and c.antes is not null and c.despues is not null
      and (c.despues->>'saldo')::numeric <> (c.antes->>'saldo')::numeric) s;
$$;

-- Ajuste de cuadre: SOLO cuando el usuario lo decide; queda marcado "diferencia sin explicar"
create or replace function ajustar_cuenta(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c cuentas := _cuenta((p->>'cuenta_id')::uuid); v_real numeric := (p->>'saldo_real')::numeric; mid bigint;
begin
  if v_real is null then raise exception 'Escribe la plata real de la cuenta.'; end if;
  if v_real = c.saldo then raise exception 'No hay diferencia en %.', c.nombre; end if;
  mid := _iniciar(p_version, 'ajuste', format('Ajuste de cuadre en %s: la app tenía %s y había %s (diferencia %s)%s', c.nombre, c.saldo, v_real, v_real - c.saldo,
    case when coalesce(p->>'nota','') <> '' then ' · ' || (p->>'nota') else '' end));
  update movimientos set marca = 'diferencia sin explicar' where id = mid;
  update cuentas set saldo = v_real where id = c.id;
  return _terminar();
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
  movimientos_cuenta(uuid,date), ajustar_cuenta(bigint,jsonb)
to authenticated;
