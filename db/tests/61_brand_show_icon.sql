-- =====================================================================
-- Marca: «Qué se muestra» (logo o nombre) e ícono de la app (migración 20261202000400)
-- =====================================================================
\ir lib/setup.sql

\set LOGO_A '''10000000-0000-4000-a000-000000000001/logo-a1b2c3d4-0000-4000-8000-000000000000.png'''
\set ICON_A '''10000000-0000-4000-a000-000000000001/icon-a1b2c3d4-0000-4000-8000-000000000000.webp'''

:as_owner_a
-- show: logo o nombre
update public.tenant_settings set brand = jsonb_build_object('enabled', true, 'show', 'name') where tenant_id = :A;
select tests.ok((select brand ->> 'show' = 'name' from public.tenant_settings where tenant_id = :A), 'show = name: se guarda');
update public.tenant_settings set brand = jsonb_build_object('enabled', true, 'show', 'logo', 'logo_path', :LOGO_A) where tenant_id = :A;
select tests.ok((select brand ->> 'show' = 'logo' from public.tenant_settings where tenant_id = :A), 'show = logo con logo cargado: se guarda');
select tests.throws(format($$update public.tenant_settings set brand = '{"enabled": true, "show": "logo"}' where tenant_id = %L$$, :A),
                    'show = logo SIN logo: no se puede guardar', 'no hay ningún logo cargado');
select tests.throws(format($$update public.tenant_settings set brand = '{"show": "ambos"}' where tenant_id = %L$$, :A),
                    'show con otro valor: rechazado', 'el logo o el nombre');
select tests.throws(format($$update public.tenant_settings set brand = '{"show": true}' where tenant_id = %L$$, :A),
                    'show que no es texto: rechazado', 'el logo o el nombre');

-- Las marcas viejas (sin show ni ícono) siguen valiendo: el código anterior guarda así
update public.tenant_settings set brand = jsonb_build_object('enabled', true, 'primary', '#e91e63', 'logo_path', :LOGO_A) where tenant_id = :A;
select tests.ok((select not brand ? 'show' and not brand ? 'icon_path' from public.tenant_settings where tenant_id = :A),
                'marca sin show ni ícono (código anterior): se guarda igual');

-- icon_path: solo en la carpeta de la propia barbería, con el nombre icon-<uuid>
update public.tenant_settings set brand = jsonb_build_object('enabled', true, 'icon_path', :ICON_A) where tenant_id = :A;
select tests.ok((select brand ->> 'icon_path' = :ICON_A from public.tenant_settings where tenant_id = :A), 'ícono de su carpeta: aceptado');
select tests.throws(format($$update public.tenant_settings set brand = '{"icon_path": "%s/icon-a1b2c3d4-0000-4000-8000-000000000000.png"}' where tenant_id = %L$$, :B, :A),
                    'ícono de la carpeta de OTRA barbería: rechazado', 'ícono de la app no es válido');
select tests.throws(format($$update public.tenant_settings set brand = '{"icon_path": "%s/icon-a1b2c3d4-0000-4000-8000-000000000000.svg"}' where tenant_id = %L$$, :A, :A),
                    'ícono SVG: rechazado', 'ícono de la app no es válido');
select tests.throws(format($$update public.tenant_settings set brand = jsonb_build_object('icon_path', %L) where tenant_id = %L$$, :LOGO_A, :A),
                    'un logo no sirve como ícono (otro nombre de archivo)', 'ícono de la app no es válido');

:as_anon
select tests.ok((select brand ->> 'icon_path' = :ICON_A from public.get_public_studio('lavalle')),
                'la página pública recibe el ícono (para el manifest)');

-- Sin settings.manage no se cambia
:as_pro_a
select tests.ok((select tests.affected(format($$update public.tenant_settings set brand = '{"show": "name"}' where tenant_id = %L$$, :A))) = 0,
                'barbero A: no puede cambiar qué se muestra');
:as_owner_b
select tests.ok((select tests.affected(format($$update public.tenant_settings set brand = '{}' where tenant_id = %L$$, :A))) = 0,
                'dueño B: no puede cambiar la marca de A');

-- Storage: el ícono va en la carpeta de la barbería
:as_super
insert into storage.objects (bucket_id, name) values ('brand', :B || '/icon-b0000000-0000-4000-8000-000000000000.png');
:as_owner_a
insert into storage.objects (bucket_id, name) values ('brand', :A || '/icon-a0000000-0000-4000-8000-000000000000.png');
select tests.ok(true, 'dueño A: sube un ícono a la carpeta de su barbería');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('brand', '%s/icon-c0000000-0000-4000-8000-000000000000.png')$$, :B),
                    'dueño A: no puede subir un ícono a la carpeta de B', 'row-level security');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('brand', '%s/icono-c0000000-0000-4000-8000-000000000000.png')$$, :A),
                    'dueño A: solo icon-<uuid> (ni otros nombres)', 'row-level security');
select tests.ok((select tests.affected(format($$delete from storage.objects where name = '%s/icon-b0000000-0000-4000-8000-000000000000.png'$$, :B))) = 0,
                'dueño A: no puede borrar el ícono de B');
select tests.ok((select tests.affected(format($$delete from storage.objects where name = '%s/icon-a0000000-0000-4000-8000-000000000000.png'$$, :A))) = 1,
                'dueño A: puede borrar su propio ícono');
:as_pro_a
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('brand', '%s/icon-d0000000-0000-4000-8000-000000000000.png')$$, :A),
                    'barbero A (sin settings.manage): no puede subir íconos', 'row-level security');

\ir lib/finish.sql
