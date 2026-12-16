-- =====================================================================
-- Etapa 7 · Acceso: personas autorizadas por correo y roles
-- Por ahora todos los roles pueden ver y registrar todo; el rol queda
-- guardado para limitar permisos después.
-- =====================================================================
alter table perfiles drop constraint if exists perfiles_rol_check;
alter table perfiles add constraint perfiles_rol_check check (rol in ('dueño','administrador','empleado','developer'));
alter table perfiles add column if not exists email text;

create table if not exists autorizados (
  email text primary key,
  nombre text not null,
  rol text not null check (rol in ('dueño','administrador','empleado','developer')),
  activo boolean not null default true
);
alter table autorizados enable row level security;
drop policy if exists leer on autorizados;
create policy leer on autorizados for select to authenticated using (es_usuario());
grant select on autorizados to authenticated;
revoke insert, update, delete, truncate on autorizados from anon, authenticated;
revoke all on autorizados from anon;

insert into autorizados (email, nombre, rol) values
  ('96jecs@gmail.com', 'Juan', 'dueño'),
  ('lopezjcl.2001@gmail.com', 'Julio', 'administrador'),
  ('ahumadarojano@hotmail.com', 'Edward', 'dueño'),
  ('alex.avila25@outlook.com', 'Alex', 'developer')
on conflict (email) do update set nombre = excluded.nombre, rol = excluded.rol, activo = true;

-- Cuando se crea una cuenta con un correo autorizado, queda con su perfil
create or replace function _perfil_desde_autorizados() returns trigger
language plpgsql security definer set search_path = public as $$
declare a autorizados;
begin
  select * into a from autorizados where lower(email) = lower(new.email) and activo;
  if a.email is not null then
    insert into perfiles (user_id, nombre, rol, activo, email) values (new.id, a.nombre, a.rol, true, lower(new.email))
    on conflict (user_id) do update set nombre = excluded.nombre, rol = excluded.rol, activo = true, email = excluded.email;
  end if;
  return new;
end $$;
drop trigger if exists perfil_desde_autorizados on auth.users;
create trigger perfil_desde_autorizados after insert or update of email on auth.users
  for each row execute function _perfil_desde_autorizados();

-- Cuentas que ya existan con esos correos
insert into perfiles (user_id, nombre, rol, activo, email)
select u.id, a.nombre, a.rol, true, lower(u.email) from auth.users u join autorizados a on lower(a.email) = lower(u.email) where a.activo
on conflict (user_id) do update set nombre = excluded.nombre, rol = excluded.rol, activo = true, email = excluded.email;

revoke execute on function _perfil_desde_autorizados() from public, anon, authenticated;
