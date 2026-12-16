-- Corregir una venta: los equipos que ya estaban en la factura se identifican por venta_item_id,
-- porque al revertir vuelven al inventario y pueden quedar en otra fila.
create or replace function guardar_venta(p_version bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare vid uuid := nullif(p->>'id','')::uuid; num int; v ventas; abonos numeric := 0; nom text; resumen text;
  fotos jsonb := '{}'; it jsonb; items jsonb := '[]'; s jsonb; cid uuid;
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
    select coalesce(jsonb_object_agg(id::text, to_jsonb(vi)), '{}') into fotos from venta_items vi where venta_id = vid;
    abonos := _revertir_venta(vid, false);
    update ventas set editada = now() where id = vid;
    -- traducir venta_item_id -> color del inventario donde quedó
    for it in select * from jsonb_array_elements(coalesce(p->'items','[]')) loop
      if coalesce(it->>'venta_item_id','') <> '' then
        s := fotos -> (it->>'venta_item_id');
        if s is null then raise exception 'Un equipo de la factura ya no existe; recarga e intenta de nuevo.'; end if;
        select c.id into cid from inventario_colores c join inventario i on i.id = c.item_id
          where i.seccion = s->>'seccion' and i.modelo = s->>'modelo' and i.capacidad = s->>'capacidad'
            and i.costo = (s->>'costo')::numeric and c.color = s->>'color' and i.venta_id is null
          order by (i.id::text = s->>'item_id') desc limit 1;
        it := it || jsonb_build_object('color_id', cid);
      end if;
      items := items || it;
    end loop;
    p := p || jsonb_build_object('items', items);
  end if;
  v := _aplicar_venta(vid, p, abonos);
  return _terminar() || jsonb_build_object('venta_id', vid, 'numero', v.numero);
end $$;

-- Avisos: un equipo que ya está en la factura (corrección) se revisa con su foto
create or replace function revisar_venta(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare x jsonb; av jsonb := '[]'; vid uuid := nullif(p->>'id','')::uuid; c inventario_colores; i inventario; vi venta_items;
  d record; ced text := coalesce(p->>'cedula',''); cli text := lower(trim(coalesce(p->>'cliente','')));
  v_sec text; v_mod text; v_cap text; v_col text; v_costo numeric;
begin
  if not es_usuario() then raise exception 'NO_AUTORIZADO: tu usuario no tiene permiso.'; end if;
  for x in select * from jsonb_array_elements(coalesce(p->'items','[]')) loop
    if coalesce(x->>'venta_item_id','') <> '' then
      select * into vi from venta_items where id = (x->>'venta_item_id')::uuid;
      v_sec := vi.seccion; v_mod := vi.modelo; v_cap := vi.capacidad; v_col := vi.color; v_costo := vi.costo;
    else
      select * into c from inventario_colores where id = (x->>'color_id')::uuid;
      select * into i from inventario where id = c.item_id;
      v_sec := i.seccion; v_mod := i.modelo; v_cap := i.capacidad; v_col := c.color; v_costo := i.costo;
    end if;
    if v_sec in ('nuevo','usado') then
      if coalesce(x->>'imei','') = '' then av := av || to_jsonb(format('Falta el IMEI de %s %s %s.', v_mod, v_cap, v_col));
      elsif exists (select 1 from venta_items vi2 join ventas v on v.id = vi2.venta_id
                    where vi2.imei = x->>'imei' and not vi2.devuelto and v.estado = 'activa' and (vid is null or v.id <> vid)) then
        av := av || to_jsonb(format('El IMEI %s ya aparece vendido en otra factura.', x->>'imei'));
      end if;
    end if;
    if (x->>'precio')::numeric < v_costo then
      av := av || to_jsonb(format('%s %s se vende por debajo del costo (costo %s, precio %s).', v_mod, v_cap, v_costo, x->>'precio'));
    end if;
  end loop;
  for d in select persona, saldo, fecha_pago from por_cobrar
           where saldo > 0 and fecha_pago < hoy() and tipo = 'cliente' and (vid is null or venta_id is distinct from vid)
             and ((ced <> '' and cedula = ced) or (cli <> '' and lower(trim(persona)) = cli)) loop
    av := av || to_jsonb(format('%s tiene una deuda vencida de %s desde el %s.', d.persona, d.saldo, to_char(d.fecha_pago, 'DD/MM/YYYY')));
  end loop;
  return av;
end $$;
revoke execute on function guardar_venta(bigint,jsonb), revisar_venta(jsonb) from public, anon;
grant execute on function guardar_venta(bigint,jsonb), revisar_venta(jsonb) to authenticated;
