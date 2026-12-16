-- =====================================================================
-- Etapa 6 · Extras: precios por modelo, cierre de mes y copia de seguridad
-- =====================================================================
create table if not exists precios (
  id uuid primary key default gen_random_uuid(),
  seccion text not null check (seccion in ('nuevo','usado','accesorio')),
  modelo text not null,
  capacidad text not null default '',
  precio_detal numeric check (precio_detal is null or precio_detal >= 0),
  precio_mayor numeric check (precio_mayor is null or precio_mayor >= 0),
  actualizado timestamptz not null default now(),
  unique (seccion, modelo, capacidad)
);
create table if not exists cierres_mes (
  id uuid primary key default gen_random_uuid(),
  mes text not null unique,
  cerrado timestamptz not null default now(),
  usuario text not null default '',
  resumen jsonb not null,
  balance jsonb not null
);
do $$
declare t text;
begin
  foreach t in array array['precios','cierres_mes'] loop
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

-- Guardar varios precios a la vez. p: [{seccion, modelo, capacidad, precio_detal, precio_mayor}]
create or replace function guardar_precios(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; n int := 0;
begin
  if jsonb_array_length(coalesce(p,'[]')) = 0 then raise exception 'No hay precios para guardar.'; end if;
  perform _iniciar(p_version, 'precios', format('Actualizó %s precio(s): %s', jsonb_array_length(p),
    (select string_agg(trim((j->>'modelo') || ' ' || coalesce(j->>'capacidad','')), ', ') from jsonb_array_elements(p) j)));
  for x in select * from jsonb_array_elements(p) loop
    insert into precios (seccion, modelo, capacidad, precio_detal, precio_mayor, actualizado)
    values (x->>'seccion', x->>'modelo', coalesce(x->>'capacidad',''), nullif(x->>'precio_detal','')::numeric, nullif(x->>'precio_mayor','')::numeric, now())
    on conflict (seccion, modelo, capacidad) do update
      set precio_detal = excluded.precio_detal, precio_mayor = excluded.precio_mayor, actualizado = now();
    n := n + 1;
  end loop;
  return _terminar();
end $$;

-- Cerrar el mes: guarda la foto del resumen y del balance (no bloquea cambios)
create or replace function cerrar_mes(p_version bigint, p_mes text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare nom text; r jsonb;
begin
  if p_mes !~ '^\d{4}-\d{2}$' then raise exception 'Mes no válido.'; end if;
  if p_mes > to_char(hoy(), 'YYYY-MM') then raise exception 'No se puede cerrar un mes que no ha empezado.'; end if;
  perform _iniciar(p_version, 'cierre_mes', format('Cerró el mes %s', p_mes));
  select nombre into nom from perfiles where user_id = auth.uid();
  r := _resumen_mes(p_mes);
  insert into cierres_mes (mes, usuario, resumen, balance) values (p_mes, nom, r, calcular_balance())
  on conflict (mes) do update set cerrado = now(), usuario = excluded.usuario, resumen = excluded.resumen, balance = excluded.balance;
  return _terminar();
end $$;

-- Copia de seguridad: todas las tablas en un solo JSON
create or replace function respaldo() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t text; v jsonb; out jsonb := jsonb_build_object('app', 'Juls Mobile · Balance', 'generado', now());
begin
  if not es_usuario() then raise exception 'NO_AUTORIZADO: tu usuario no tiene permiso.'; end if;
  foreach t in array array['config','cuentas','categorias_gasto','inventario','inventario_colores','por_entregar','por_cobrar','cuotas',
    'deudas','ventas','venta_items','devoluciones','gastos','otros_ingresos','compras','compromisos','compromiso_pagos','precios',
    'cierres','cierres_mes','movimientos','perfiles'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from %I x', t) into v;
    out := out || jsonb_build_object(t, v);
  end loop;
  return out;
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
  guardar_compromiso(bigint,jsonb), quitar_compromiso(bigint,uuid), pagar_compromiso(bigint,jsonb), resumen_mes(text),
  guardar_precios(bigint,jsonb), cerrar_mes(bigint,text), respaldo()
to authenticated;
