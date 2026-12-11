-- =====================================================================
-- Marca: «Foto de portada» (bienvenida del sitio)
--
--   cover_path  "<tenant_id>/cover-<uuid>.<png|jpg|webp>"   foto de fondo de la bienvenida
--
-- Por defecto la bienvenida usa el poste de barbería de NAVA (public/fondos/bienvenida.webp); con la
-- marca propia activada y una foto cargada, la de la barbería. Opcional y compatible con el código
-- anterior (que no lo escribe). Storage: el bucket "brand" acepta también "cover-<uuid>" en la carpeta
-- de la barbería. app.validate_brand es la de 20261202000400 más este dato.
-- =====================================================================

create or replace function app.validate_brand(p_tenant uuid, p_brand jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_out    jsonb := '{}'::jsonb;
  v_key    text;
  v_val    jsonb;
  v_bg     text;
  v_uuid   constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
begin
  if p_brand is null or jsonb_typeof(p_brand) <> 'object' then
    raise exception 'La marca tiene que ser un objeto' using errcode = '22023';
  end if;

  for v_key, v_val in select * from jsonb_each(p_brand) loop
    if v_key in ('primary', 'accent', 'background') then
      if jsonb_typeof(v_val) <> 'string' or (v_val #>> '{}') !~ '^#[0-9a-fA-F]{6}$' then
        raise exception 'El color "%" tiene que tener el formato #rrggbb', v_key using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_object(v_key, lower(v_val #>> '{}'));
    elsif v_key = 'logo_path' then
      if jsonb_typeof(v_val) <> 'string'
         or (v_val #>> '{}') !~ ('^' || p_tenant::text || '/logo-' || v_uuid || '\.(png|jpg|webp)$') then
        raise exception 'El logo no es válido para esta barbería' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_object(v_key, v_val #>> '{}');
    elsif v_key = 'icon_path' then
      if jsonb_typeof(v_val) <> 'string'
         or (v_val #>> '{}') !~ ('^' || p_tenant::text || '/icon-' || v_uuid || '\.(png|jpg|webp)$') then
        raise exception 'El ícono de la app no es válido para esta barbería' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_object(v_key, v_val #>> '{}');
    elsif v_key = 'cover_path' then
      if jsonb_typeof(v_val) <> 'string'
         or (v_val #>> '{}') !~ ('^' || p_tenant::text || '/cover-' || v_uuid || '\.(png|jpg|webp)$') then
        raise exception 'La foto de portada no es válida para esta barbería' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_object(v_key, v_val #>> '{}');
    elsif v_key = 'show' then
      if jsonb_typeof(v_val) <> 'string' or (v_val #>> '{}') not in ('logo', 'name') then
        raise exception 'Lo que se muestra tiene que ser el logo o el nombre' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_object(v_key, v_val #>> '{}');
    elsif v_key = 'enabled' then
      if jsonb_typeof(v_val) <> 'boolean' then
        raise exception 'La marca propia se activa con sí o no' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_object(v_key, v_val);
    else
      raise exception 'Dato de marca desconocido: %', v_key using errcode = '22023';
    end if;
  end loop;

  if v_out ->> 'show' = 'logo' and not v_out ? 'logo_path' then
    raise exception 'Elegiste mostrar el logo, pero no hay ningún logo cargado. Subí uno o elegí «Nombre».'
      using errcode = '22023';
  end if;

  v_bg := coalesce(v_out ->> 'background', app.theme_hex('background'));

  if v_out ? 'background' and least(
       app.contrast_ratio(app.theme_hex('foreground'), v_bg),
       app.contrast_ratio(app.theme_hex('muted_foreground'), v_bg),
       app.contrast_ratio(app.theme_hex('destructive'), v_bg)) < 4.5 then
    raise exception 'El fondo es demasiado claro o intenso para leer el texto. Elegí un tono más oscuro.'
      using errcode = '22023';
  end if;

  if v_out ? 'primary' then
    if greatest(app.contrast_ratio(v_out ->> 'primary', '#ffffff'),
                app.contrast_ratio(v_out ->> 'primary', '#000000')) < 4.5 then
      raise exception 'Con ese color principal no se lee bien el texto de los botones. Probá un tono más oscuro o más claro.'
        using errcode = '22023';
    end if;
    if app.contrast_ratio(v_out ->> 'primary', v_bg) < 3 then
      raise exception 'Los botones casi no se distinguen del fondo. Elegí un color principal con más diferencia.'
        using errcode = '22023';
    end if;
  end if;

  if v_out ? 'accent' and app.contrast_ratio(v_out ->> 'accent', v_bg) < 3 then
    raise exception 'El color de acento casi no se ve sobre el fondo. Elegí uno con más diferencia.'
      using errcode = '22023';
  end if;

  return v_out;
end $$;

-- Storage: logo, ícono y foto de portada, solo en la carpeta de una barbería donde la usuaria tiene settings.manage.
create or replace function app.can_write_brand_object(p_name text) returns boolean
language sql stable set search_path = '' as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(logo|icon|cover)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$'
      then app.can(split_part(p_name, '/', 1)::uuid, 'settings.manage')
    else false
  end
$$;
