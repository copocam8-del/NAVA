-- =====================================================================
-- Tests del seed de desarrollo (Sprint 2 · paso 2)
-- Las usuarias de prueba tienen que poder iniciar sesión en cleo-dev.
-- =====================================================================
\ir lib/setup.sql

:as_super
select tests.ok((select count(*) = 8 from auth.users where email like '%.test' and email not like '%@e2e.test'),
                'seed: crea las 8 usuarias de prueba');
select tests.ok((select count(*) = 10 from auth.users where email like '%@e2e.test'),
                'seed: crea las 10 clientas del e2e de reservas');
select tests.ok(not exists (select 1 from auth.users where email like '%.test'
                            and encrypted_password is distinct from extensions.crypt(current_setting('cleo.seed_password'), encrypted_password)),
                'seed: todas tienen la contraseña de SEED_PASSWORD (hash bcrypt válido)');
select tests.ok(not exists (select 1 from auth.users where email like '%.test'
                            and encrypted_password = extensions.crypt('CleoDev-2026', encrypted_password)),
                'seed: ninguna conserva la contraseña vieja que estuvo en el repo');
select tests.ok(not exists (select 1 from auth.users where email like '%.test' and email_confirmed_at is null),
                'seed: todas tienen el email confirmado');
select tests.ok(not exists (select 1 from auth.users u where u.email like '%.test'
                            and not exists (select 1 from auth.identities i
                                            where i.user_id = u.id and i.provider = 'email'
                                              and i.provider_id = u.id::text)),
                'seed: todas tienen su identidad "email"');
select tests.ok(not exists (select 1 from auth.users where email like '%.test'
                            and (confirmation_token is null or recovery_token is null
                                 or email_change_token_new is null or email_change is null)),
                'seed: los tokens de auth quedan en '''' (Supabase Auth falla con NULL)');
select tests.ok((select count(*) = 18 from public.profiles p join auth.users u on u.id = p.id where u.email like '%.test'),
                'seed: cada usuaria tiene su perfil (trigger handle_new_user)');

-- Idempotencia: aplicar el seed otra vez no falla ni duplica filas
select count(*) as n_users_before from auth.users \gset
select count(*) as n_members_before from public.memberships \gset
\ir ../../supabase/seed.sql
select tests.ok((select count(*) from auth.users) = :n_users_before
                and (select count(*) from public.memberships) = :n_members_before
                and (select count(*) from auth.identities where provider = 'email') = :n_users_before,
                'seed: se puede aplicar dos veces sin duplicar usuarias, identidades ni membresías');

\ir lib/finish.sql
