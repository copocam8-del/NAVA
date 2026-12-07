"use server";

import { redirect } from "next/navigation";
import type { FormState } from "@/components/form/form";
import { clearAttempts, countAttempt, secondsBlocked } from "@/lib/auth-throttle";
import { waitMessage } from "@/lib/auth-throttle-rules";
import { alertOwner } from "@/lib/monitoring";
import { captchaOptions } from "@/lib/captcha";
import { isPlatformHost } from "@/lib/request";
import { serverSupabase } from "@/lib/supabase/server";
import { firstError, loginSchema } from "@/lib/validation";

const GENERIC_LOGIN_ERROR = "Email o contraseña incorrectos.";

/** Login de Cleo Admin (admin.<raíz>). Solo deja la sesión abierta a superadministradoras. */
export async function platformLoginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  if (!(await isPlatformHost())) return { error: GENERIC_LOGIN_ERROR };

  const parsed = loginSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { error: firstError(parsed.error) };

  const email = parsed.data.email;
  // Límite (Sprint 10 · S1): 3 por email cada 15 min, 10 por IP, con aviso urgente al bloquear.
  const wait = await secondsBlocked("platform_login", email);
  if (wait > 0) return { error: waitMessage(wait) };
  const failed = async (): Promise<FormState> => {
    const after = await countAttempt("platform_login", email);
    if (after > 0) await alertOwner("platform-login-blocked", "Cleo Admin: se bloquearon los ingresos por demasiados intentos fallidos.");
    return { error: after > 0 ? waitMessage(after) : GENERIC_LOGIN_ERROR };
  };

  const cap = captchaOptions(formData);
  if (!cap.ok) return { error: cap.error };

  const supabase = await serverSupabase();
  const { data, error } = await supabase.auth.signInWithPassword({ ...parsed.data, options: cap.options });
  if (error || !data.user) return failed();

  const { data: admin } = await supabase.from("platform_admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (!admin) {
    await supabase.auth.signOut({ scope: "local" });
    return failed();
  }
  await clearAttempts("platform_login", email);
  redirect("/");
}

export async function platformSignOutAction(): Promise<void> {
  const supabase = await serverSupabase();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}
