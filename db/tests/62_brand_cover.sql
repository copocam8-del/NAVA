-- =====================================================================
-- Marca: «Foto de portada» de la bienvenida (migración 20261210000100)
-- =====================================================================
\ir lib/setup.sql

\set COVER_A '''10000000-0000-4000-a000-000000000001/cover-a1b2c3d4-0000-4000-8000-000000000000.webp'''
\set ICON_A '''10000000-0000-4000-a000-000000000001/icon-a1b2c3d4-0000-4000-8000-000000000000.webp'''

:as_owner_a
-- cover_path: solo en la carpeta de la propia barbería, con el nombre cover-<uuid>
update public.tenant_settings set brand = jsonb_build_object('enabled', true, 'cover_path', :COVER_A) where tenant_id = :A;
select tests.ok((select brand ->> 'cover_path' = :COVER_A from public.tenant_settings where tenant_id = :A), 'portada de su carpeta: aceptada');
update public.tenant_settings set brand = jsonb_build_object('enabled', true, 'cover_path', :COVER_A, 'icon_path', :ICON_A, 'show', 'name') where tenant_id = :A;
select tests.ok((select brand ? 'cover_path' and brand ? 'icon_path' from public.tenant_settings where tenant_id = :A), 'portada junto con el ícono: se guardan los dos');
select tests.throws(format($$update public.tenant_settings set brand = '{"cover_path": "%s/cover-a1b2c3d4-0000-4000-8000-000000000000.webp"}' where tenant_id = %L$$, :B, :A),
                    'portada de la carpeta de OTRA barbería: rechazada', 'foto de portada no es válida');
select tests.throws(format($$update public.tenant_settings set brand = '{"cover_path": "%s/cover-a1b2c3d4-0000-4000-8000-000000000000.gif"}' where tenant_id = %L$$, :A, :A),
                    'portada GIF: rechazada', 'foto de portada no es válida');
select tests.throws(format($$update public.tenant_settings set brand = jsonb_build_object('cover_path', %L) where tenant_id = %L$$, :ICON_A, :A),
                    'un ícono no sirve como portada (otro nombre de archivo)', 'foto de portada no es válida');
select tests.throws(format($$update public.tenant_settings set brand = '{"cover_path": 5}' where tenant_id = %L$$, :A),
                    'portada que no es texto: rechazada', 'foto de portada no es válida');

-- La página pública la recibe (la bienvenida la muestra con la marca propia activada)
update public.tenant_settings set brand = jsonb_build_object('enabled', true, 'cover_path', :COVER_A) where tenant_id = :A;
:as_anon
select tests.ok((select brand ->> 'cover_path' = :COVER_A from public.get_public_studio('lavalle')),
                'la página pública recibe la foto de portada');

-- Sin settings.manage no se cambia
:as_pro_a
select tests.ok((select tests.affected(format($$update public.tenant_settings set brand = '{}' where tenant_id = %L$$, :A))) = 0,
                'barbero A: no puede cambiar la portada');
:as_owner_b
select tests.ok((select tests.affected(format($$update public.tenant_settings set brand = '{}' where tenant_id = %L$$, :A))) = 0,
                'dueño B: no puede cambiar la portada de A');

-- Storage: la portada va en la carpeta de la barbería
:as_super
insert into storage.objects (bucket_id, name) values ('brand', :B || '/cover-b0000000-0000-4000-8000-000000000000.webp');
:as_owner_a
insert into storage.objects (bucket_id, name) values ('brand', :A || '/cover-a0000000-0000-4000-8000-000000000000.webp');
select tests.ok(true, 'dueño A: sube una portada a la carpeta de su barbería');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('brand', '%s/cover-c0000000-0000-4000-8000-000000000000.webp')$$, :B),
                    'dueño A: no puede subir una portada a la carpeta de B', 'row-level security');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('brand', '%s/portada-c0000000-0000-4000-8000-000000000000.webp')$$, :A),
                    'dueño A: solo cover-<uuid> (ni otros nombres)', 'row-level security');
select tests.ok((select tests.affected(format($$delete from storage.objects where name = '%s/cover-b0000000-0000-4000-8000-000000000000.webp'$$, :B))) = 0,
                'dueño A: no puede borrar la portada de B');
select tests.ok((select tests.affected(format($$delete from storage.objects where name = '%s/cover-a0000000-0000-4000-8000-000000000000.webp'$$, :A))) = 1,
                'dueño A: puede borrar su propia portada');
:as_pro_a
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('brand', '%s/cover-d0000000-0000-4000-8000-000000000000.webp')$$, :A),
                    'barbero A (sin settings.manage): no puede subir portadas', 'row-level security');
-- El logo y el ícono se siguen pudiendo subir (la función nueva no los rompe)
:as_owner_a
insert into storage.objects (bucket_id, name) values ('brand', :A || '/logo-e0000000-0000-4000-8000-000000000000.png');
select tests.ok(true, 'dueño A: el logo se sigue subiendo');

\ir lib/finish.sql
