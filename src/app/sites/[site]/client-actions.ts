"use server";

import { redirect } from "next/navigation";
import type { FormState } from "@/components/form/form";
import { currentOrigin, currentStudio } from "@/lib/request";
import { serverSupabase } from "@/lib/supabase/server";
import { clearAttempts, countAttempt, secondsBlocked } from "@/lib/auth-throttle";
import { waitMessage } from "@/lib/auth-throttle-rules";
import { sameBrowserHint } from "@/lib/email-link-rules";
import { captchaOptions } from "@/lib/captcha";
import { LEGAL_VERSION, HEALTH_CONSENT_VERSION } from "@/lib/legal";
import {
  clientSignUpSchema, emailSchema, firstError, fullNameSchema, loginSchema, newPasswordSchema, phoneSchema, safeNext,
} from "@/lib/validation";

/**
 * Acciones de los clientes en el sitio de la barbería. La barbería sale del host.
 */

export async function googleSignInAction(formData: FormData): Promise<void> {
  const studio = await currentStudio();
  if (!studio) redirect("/");

  const next = safeNext(formData.get("next"), "/mi-ficha");
  const origin = await currentOrigin();
  const supabase = await serverSupabase();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
      queryParams: { prompt: "select_account" },
    },
  });
  if (error || !data.url) {
    console.error("signInWithOAuth", error?.code, error?.message);
    redirect("/ingresar?error=google");
  }
  redirect(data.url);
}

export async function updateMyProfileAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const studio = await currentStudio();
  if (!studio) return { error: "Esta barbería no está disponible." };

  const name = fullNameSchema.safeParse(formData.get("full_name"));
  if (!name.success) return { error: firstError(name.error) };
  const rawPhone = String(formData.get("phone") ?? "").trim();
  const phone = rawPhone ? phoneSchema.safeParse(rawPhone) : null;
  if (phone && !phone.success) return { error: firstError(phone.error) };

  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("update_my_client_profile", {
    p_slug: studio.slug,
    p_full_name: name.data,
    p_phone: phone?.data ?? "",
  });
  if (error) {
    const ours = ["42501", "P0002", "22023"];
    if (error.code && ours.includes(error.code)) return { error: error.message };
    console.error("update_my_client_profile", error.code, error.message);
    return { error: "No pudimos guardar los cambios. Probá de nuevo." };
  }
  return { ok: "Listo, guardamos tus datos." };
}

export async function createMyProfileAction(): Promise<void> {
  const studio = await currentStudio();
  if (!studio) redirect("/");
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("ensure_client_profile", { p_slug: studio.slug });
  if (error) console.error("ensure_client_profile", error.code, error.message);
  redirect("/mi-ficha");
}

// ---------------------------------------------------------------------------
// Email y contraseña (docs/acceso-clientas-plan.md)
// ---------------------------------------------------------------------------

/** Estado de los formularios de acceso: además del error/ok, qué ofrecer después. */
export type AuthFormState =
  | { error?: string; ok?: string; exists?: boolean; unconfirmed?: boolean; email?: string }
  | undefined;

const LOGIN_ERROR = "Email o contraseña incorrectos. Si te registraste con Google, usá «Continuar con Google».";

/**
 * A dónde vuelve el link del email. Las plantillas (supabase/templates/) le agregan
 * `&token_hash=…&type=…`, así que SIEMPRE tiene que llevar `?next=`.
 */
function confirmUrl(origin: string, next: string) {
  return `${origin}/auth/confirm?next=${encodeURIComponent(next)}`;
}

export async function emailSignInAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const studio = await currentStudio();
  if (!studio) return { error: "Esta barbería no está disponible." };
  const parsed = loginSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { error: firstError(parsed.error) };
  const next = safeNext(formData.get("next"), "/mi-ficha");
  const email = parsed.data.email;

  const wait = await secondsBlocked("login", email);
  if (wait > 0) return { error: waitMessage(wait), email };
  const cap = captchaOptions(formData);
  if (!cap.ok) return { error: cap.error, email };

  const supabase = await serverSupabase();
  const { error } = await supabase.auth.signInWithPassword({ ...parsed.data, options: cap.options });
  if (error) {
    if (error.code === "email_not_confirmed") {
      return { error: "Todavía no confirmaste tu email. Revisá tu casilla (y la carpeta de spam).", unconfirmed: true, email };
    }
    const after = await countAttempt("login", email);
    return { error: after > 0 ? waitMessage(after) : LOGIN_ERROR, email };
  }
  await clearAttempts("login", email);
  const { error: profileError } = await supabase.rpc("ensure_client_profile", { p_slug: studio.slug });
  if (profileError) console.error("ensure_client_profile", profileError.code, profileError.message);
  redirect(next);
}

export async function emailSignUpAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const studio = await currentStudio();
  if (!studio) return { error: "Esta barbería no está disponible." };
  const parsed = clientSignUpSchema.safeParse({
    full_name: formData.get("full_name"), email: formData.get("email"), phone: formData.get("phone"), password: formData.get("password"),
  });
  if (!parsed.success) return { error: firstError(parsed.error) };
  if (formData.get("accept_legal") !== "on") return { error: "Para crear la cuenta tenés que aceptar los términos y la política de privacidad." };
  const { email, password, full_name, phone } = parsed.data;
  const next = safeNext(formData.get("next"), "/mi-ficha");

  const wait = await secondsBlocked("signup", email);
  if (wait > 0) return { error: waitMessage(wait), email };
  const cap = captchaOptions(formData);
  if (!cap.ok) return { error: cap.error, email };
  await countAttempt("signup", email);

  const origin = await currentOrigin();
  const supabase = await serverSupabase();
  const { data, error } = await supabase.auth.signUp({
    email, password, options: { emailRedirectTo: confirmUrl(origin, next), data: { full_name, phone, legal_version: LEGAL_VERSION }, ...cap.options },
  });
  if (error) {
    if (error.code === "user_already_exists" || error.code === "email_exists") return { exists: true, email };
    if (error.code === "weak_password") return { error: "Esa contraseña es demasiado débil. Probá con otra más larga." };
    if (error.code === "over_email_send_rate_limit" || error.code === "over_request_rate_limit") {
      return { error: "Se enviaron demasiados emails en poco tiempo. Esperá unos minutos y probá de nuevo." };
    }
    if (error.code === "email_address_invalid" || error.code === "email_address_not_authorized") {
      return { error: "No pudimos enviarte el email de confirmación a esa dirección. Revisá que esté bien escrita." };
    }
    console.error("signUp", error.code, error.message);
    return { error: "No pudimos crear la cuenta. Probá de nuevo." };
  }
  // Email que ya tenía cuenta (de otra barbería o de Google): Supabase no la crea de nuevo.
  if (data.user && (data.user.identities?.length ?? 0) === 0) return { exists: true, email };
  // Si el proyecto no pide confirmar el email (solo desarrollo), la sesión ya está abierta.
  if (data.session) {
    const { error: profileError } = await supabase.rpc("ensure_client_profile", { p_slug: studio.slug });
    if (profileError) console.error("ensure_client_profile", profileError.code, profileError.message);
    redirect(next);
  }
  return {
    ok: `Te enviamos un email a ${email} para confirmar tu cuenta (revisá también la carpeta de spam).${sameBrowserHint}`,
    email,
  };
}

/**
 * Reenviar el link: el de confirmar la cuenta o, con `tipo=recovery`, el de la contraseña nueva
 * (pantalla de link vencido). Siempre la misma respuesta: no revela si el email tiene cuenta.
 */
export async function resendConfirmationAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const studio = await currentStudio();
  if (!studio) return { error: "Esta barbería no está disponible." };
  const parsed = emailSchema.safeParse(formData.get("email"));
  if (!parsed.success) return { error: firstError(parsed.error) };
  const wait = await secondsBlocked("recover", parsed.data);
  if (wait > 0) return { error: waitMessage(wait) };
  const cap = captchaOptions(formData);
  if (!cap.ok) return { error: cap.error };
  await countAttempt("recover", parsed.data);
  const origin = await currentOrigin();
  const supabase = await serverSupabase();
  if (formData.get("tipo") === "recovery") {
    const { error } = await supabase.auth.resetPasswordForEmail(parsed.data, {
      redirectTo: confirmUrl(origin, "/ingresar/nueva-clave"), ...cap.options,
    });
    if (error) console.error("resetPasswordForEmail", error.code, error.message);
    return { ok: `Si ese email tiene una cuenta, te enviamos un link nuevo. Revisá tu casilla (y la carpeta de spam).${sameBrowserHint}` };
  }
  const next = safeNext(formData.get("next"), "/mi-ficha");
  const { error } = await supabase.auth.resend({
    type: "signup", email: parsed.data, options: { emailRedirectTo: confirmUrl(origin, next), ...cap.options },
  });
  if (error) console.error("resend", error.code, error.message);
  return {
    ok: `Si tu cuenta todavía no está confirmada, te enviamos un link nuevo. Revisá tu casilla (y la carpeta de spam).${sameBrowserHint} Si ya la habías confirmado, ingresá con tu email y contraseña.`,
  };
}

/** Olvidé mi contraseña. Siempre la misma respuesta: no revela si el email tiene cuenta. */
export async function clientRecoverAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const studio = await currentStudio();
  if (!studio) return { error: "Esta barbería no está disponible." };
  const parsed = emailSchema.safeParse(formData.get("email"));
  if (!parsed.success) return { error: firstError(parsed.error) };
  const wait = await secondsBlocked("recover", parsed.data);
  if (wait > 0) return { error: waitMessage(wait) };
  const cap = captchaOptions(formData);
  if (!cap.ok) return { error: cap.error };
  await countAttempt("recover", parsed.data);
  const supabase = await serverSupabase();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data, {
    redirectTo: confirmUrl(await currentOrigin(), "/ingresar/nueva-clave"), ...cap.options,
  });
  if (error) console.error("resetPasswordForEmail", error.code, error.message);
  return {
    ok: `Si ese email tiene una cuenta, te enviamos un link para crear una contraseña nueva.${sameBrowserHint}`,
  };
}

/** Contraseña nueva (con la sesión que abrió el link del email). */
export async function clientNewPasswordAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const studio = await currentStudio();
  if (!studio) return { error: "Esta barbería no está disponible." };
  const parsed = newPasswordSchema.safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return { error: firstError(parsed.error) };
  const supabase = await serverSupabase();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { error: "El link venció. Pedí uno nuevo desde «Olvidé mi contraseña»." };
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "same_password") return { error: "La contraseña nueva tiene que ser distinta de la anterior." };
    if (error.code === "weak_password") return { error: "Esa contraseña es demasiado débil. Probá con otra más larga." };
    return { error: "No pudimos cambiar la contraseña. Probá de nuevo." };
  }
  // Cambió la contraseña: se cierran las sesiones en los otros dispositivos (Sprint 10 · S11).
  await supabase.auth.signOut({ scope: "others" });
  const { error: profileError } = await supabase.rpc("ensure_client_profile", { p_slug: studio.slug });
  if (profileError) console.error("ensure_client_profile", profileError.code, profileError.message);
  redirect("/mi-ficha?clave=1");
}

export async function clientSignOutAction(): Promise<void> {
  const supabase = await serverSupabase();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/");
}

/** «Autorizo a guardar mis alergias» (Sprint 10 · §9): consentimiento expreso para datos de salud. */
export async function giveHealthConsentAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const studio = await currentStudio();
  if (!studio) return { error: "Esta barbería no está disponible." };
  if (formData.get("consent") !== "on") return { error: "Marcá la casilla para dar tu autorización." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("give_health_consent", { p_slug: studio.slug, p_version: HEALTH_CONSENT_VERSION });
  if (error) return { error: "No pudimos guardar tu autorización. Probá de nuevo." };
  return { ok: "Listo: la barbería puede guardar tus alergias o cuidados de salud." };
}

/** Retirar la autorización: se borran las alergias guardadas. */
export async function revokeHealthConsentAction(): Promise<FormState> {
  const studio = await currentStudio();
  if (!studio) return { error: "Esta barbería no está disponible." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("revoke_health_consent", { p_slug: studio.slug });
  if (error) return { error: "No pudimos retirar tu autorización. Probá de nuevo." };
  return { ok: "Listo: retiraste tu autorización y borramos tus datos de salud de esta barbería." };
}

/** Aceptar los términos y la política de privacidad (quien entró con Google, o cuando cambian). */
export async function acceptLegalAction(_prev: FormState, formData: FormData): Promise<FormState> {
  if (formData.get("accept_legal") !== "on") return { error: "Marcá la casilla para aceptarlos." };
  const supabase = await serverSupabase();
  const { error } = await supabase.rpc("accept_legal", { p_version: LEGAL_VERSION });
  if (error) return { error: "No pudimos guardarlo. Probá de nuevo." };
  return { ok: "Gracias: quedó registrado." };
}
