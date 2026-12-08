-- =====================================================================
-- NAVA · Colores del tema de NAVA (docs/referencias/pantallas.jpg)
--
--   El tema pasa del negro cálido y el champagne rosado de Cleo a un negro neutro y un
--   champagne metálico. app.theme_hex tiene que coincidir con THEME (src/lib/brand.ts),
--   que sale de src/app/globals.css: lo controla src/lib/theme-db.test.ts.
--   Los colores propios ya guardados no se invalidan: el texto y el fondo de NAVA tienen
--   la misma luminosidad que antes (solo cambió el tono).
-- =====================================================================

create or replace function app.theme_hex(p_name text) returns text
language sql immutable set search_path = '' as $$
  select case p_name
    when 'background'       then '#0c0c0b'
    when 'foreground'       then '#f6efea'
    when 'muted_foreground' then '#ccc3bb'
    when 'destructive'      then '#f2948c'
  end
$$;
