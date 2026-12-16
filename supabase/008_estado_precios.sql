-- estado() ahora incluye la tabla de precios (para ventas, cotizaciones y lista de precios)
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
    'precios', coalesce((select jsonb_agg(to_jsonb(x) order by x.seccion, x.modelo, x.capacidad) from precios x), '[]'),
    'hoy', hoy()
  );
end $$;
revoke execute on function estado() from public, anon;
grant execute on function estado() to authenticated;
