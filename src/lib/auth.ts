import "server-only";
import type { User } from "@supabase/supabase-js";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { currentStudioShell } from "@/lib/request";
import { getStudioShell, type PublicStudio } from "@/lib/studio";
import { serverSupabase } from "@/lib/supabase/server";
import { sessionMfa } from "@/lib/mfa";
import { roleRequiresMfa } from "@/lib/mfa-rules";

/**
 * Capa de acceso (DAL): toda verificación de sesión y permisos del lado de Next pasa
 * por acá. La base vuelve a validar todo con RLS y las RPC.
 */

/** Usuaria verificada contra Supabase Auth (no solo leyendo la cookie). */
export const getUser = cache(async (): Promise<User | null> => {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
});

export type StaffContext = {
  /** Sprint 10: ¿su rol exige los dos pasos? (dueño, encargado) */
  mfaRequired: boolean;
  user: User;
  studio: PublicStudio;
  tenantId: string;
  roleKey: string;
  roleName: string;
  permissions: string[];
};

/** Membresía activa de la usuaria en ESA barbería (por slug), o null. */
export const getStaffContext = cache(async (siteParam: string): Promise<StaffContext | null> => {
  const [user, studio] = await Promise.all([getUser(), getStudioShell(siteParam)]);
  if (!user || !studio) return null;

  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("my_studios");
  if (error) throw new Error(`No se pudo leer la membresía: ${error.message}`);
  const row = (data as Array<{
    tenant_id: string; slug: string; role_key: string; role_name: string; permissions: string[];
  }>).find((s) => s.slug === studio.slug);
  if (!row) return null;

  return {
    mfaRequired: roleRequiresMfa(row.role_key),
    user,
    studio,
    tenantId: row.tenant_id,
    roleKey: row.role_key,
    roleName: row.role_name,
    permissions: row.permissions,
  };
});

/**
 * Para páginas del panel (/admin): sin sesión → login; con sesión pero sin membresía
 * en esta barbería → 404 (no revela que el panel existe).
 */
export async function requireStaff(siteParam: string, currentPath = "/admin"): Promise<StaffContext> {
  const user = await getUser();
  if (!user) redirect(`/admin/login?next=${encodeURIComponent(currentPath)}`);
  const ctx = await getStaffContext(siteParam);
  if (!ctx) notFound();
  // Dos pasos (Sprint 10 · §5): dueño y encargado necesitan la sesión verificada (la base
  // también lo exige; acá se manda a la pantalla del código en vez de mostrar todo vacío).
  if (ctx.mfaRequired && !(await sessionMfa()).fresh) {
    redirect(`/admin/dos-pasos?next=${encodeURIComponent(currentPath)}`);
  }
  return ctx;
}

/** Igual que requireStaff, y además exige un permiso. Sin el permiso → 404. */
export async function requirePermission(siteParam: string, permission: string, currentPath: string) {
  const ctx = await requireStaff(siteParam, currentPath);
  if (!ctx.permissions.includes(permission)) notFound();
  return ctx;
}

export function can(ctx: StaffContext, permission: string): boolean {
  return ctx.permissions.includes(permission);
}

/** ¿Es superadministradora de NAVA? (platform_admins, con RLS: solo ve su propia fila). */
export const isPlatformAdmin = cache(async (): Promise<boolean> => {
  const user = await getUser();
  if (!user) return false;
  const supabase = await serverSupabase();
  const { data, error } = await supabase.from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (error) throw new Error(`No se pudo verificar NAVA Admin: ${error.message}`);
  return Boolean(data);
});

/**
 * Para Server Actions del panel: la persona y su membresía en la barbería del HOST
 * actual (nunca de un campo del formulario). null si no hay sesión o no es del equipo.
 */
export async function currentStaff(): Promise<StaffContext | null> {
  const studio = await currentStudioShell();
  if (!studio) return null;
  const ctx = await getStaffContext(studio.slug);
  if (ctx?.mfaRequired && !(await sessionMfa()).fresh) return null;
  return ctx;
}

/**
 * NAVA Admin con la sesión verificada (Sprint 10 · §5). Sin sesión → login; sin el código →
 * pantalla del código; si no es superadministradora → null (la página da 404).
 */
export async function requirePlatformAdmin(): Promise<User | null> {
  const user = await getUser();
  if (!user) redirect("/login");
  if (!(await isPlatformAdmin())) return null;
  if (!(await sessionMfa()).fresh) redirect("/dos-pasos");
  return user;
}
