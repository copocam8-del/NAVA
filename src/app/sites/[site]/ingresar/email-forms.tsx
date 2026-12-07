"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Captcha } from "@/components/form/captcha";
import { Field, FormMessage, SubmitButton } from "@/components/form/form";
import { buttonVariants } from "@/components/ui/button";
import {
  clientNewPasswordAction, clientRecoverAction, emailSignInAction, emailSignUpAction, resendConfirmationAction,
  type AuthFormState,
} from "../client-actions";

const link = "text-sm text-foreground underline underline-offset-4";
const q = (next: string) => (next === "/mi-ficha" ? "" : `?next=${encodeURIComponent(next)}`);

/** Reenviar el email de confirmación (cuando todavía no la confirmó). */
function ResendForm({ email, next }: { email: string; next: string }) {
  const [state, action] = useActionState<AuthFormState, FormData>(resendConfirmationAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="email" value={email} />
      <input type="hidden" name="next" value={next} />
      <Captcha resetKey={state} />
      <SubmitButton variant="outline" pendingText="Enviando…">Reenviar el email de confirmación</SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}

/** «Reenviarme el link» (pantalla de link vencido o inválido). */
export function ResendLinkForm({ kind, next }: { kind: "signup" | "recovery"; next: string }) {
  const [state, action] = useActionState<AuthFormState, FormData>(resendConfirmationAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="tipo" value={kind} />
      <input type="hidden" name="next" value={next} />
      <Field label="Tu email" name="email" type="email" autoComplete="email" required />
      <Captcha resetKey={state} />
      <FormMessage state={state} />
      {!state?.ok && <SubmitButton pendingText="Enviando…">Reenviarme el link</SubmitButton>}
    </form>
  );
}

/** Ingresar con email y contraseña. */
export function EmailSignInForm({ next, initialError }: { next: string; initialError?: string }) {
  const [state, action] = useActionState<AuthFormState, FormData>(emailSignInAction, initialError ? { error: initialError } : undefined);
  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-col gap-4">
        <input type="hidden" name="next" value={next} />
        <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state?.email} />
        <Field label="Contraseña" name="password" type="password" autoComplete="current-password" required />
        <Captcha resetKey={state} />
        <FormMessage state={state} />
        <SubmitButton pendingText="Ingresando…">Ingresar</SubmitButton>
      </form>
      {state?.unconfirmed && state.email && <ResendForm email={state.email} next={next} />}
      <div className="flex flex-col items-center gap-2">
        <Link href={`/ingresar/recuperar${q(next)}`} className={link}>Olvidé mi contraseña</Link>
        <p className="text-sm text-muted-foreground">
          ¿No tenés cuenta? <Link href={`/ingresar/registro${q(next)}`} className={link}>Creala con tu email</Link>
        </p>
      </div>
    </div>
  );
}

/** Registro: nombre, email, WhatsApp y contraseña (con confirmación por email). */
export function EmailSignUpForm({ next }: { next: string }) {
  const [state, action] = useActionState<AuthFormState, FormData>(emailSignUpAction, undefined);
  if (state?.exists) {
    return (
      <div role="status" className="flex flex-col gap-4">
        <p className="rounded-2xl border border-border bg-[#1d1716]/85 p-3.5 text-sm text-foreground">
          Ya tenés una cuenta de NAVA con {state.email}. Iniciá sesión con tu contraseña o, si la creaste con Google,
          con «Continuar con Google».
        </p>
        <Link href={`/ingresar${q(next)}`} className={buttonVariants({ size: "lg", className: "h-11" })}>Iniciar sesión</Link>
        <Link href={`/ingresar/recuperar${q(next)}`} className={`${link} text-center`}>Olvidé mi contraseña</Link>
      </div>
    );
  }
  if (state?.ok) {
    return (
      <div className="flex flex-col gap-4">
        <FormMessage state={{ ok: state.ok }} />
        {state.email && <ResendForm email={state.email} next={next} />}
        <Link href={`/ingresar${q(next)}`} className={`${link} text-center`}>Volver a ingresar</Link>
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <Field label="Nombre y apellido" name="full_name" autoComplete="name" required maxLength={120} />
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state?.email} />
      <Field label="WhatsApp" name="phone" type="tel" autoComplete="tel" required maxLength={30}
        hint="Para que la barbería pueda avisarte sobre tus turnos y pedidos." />
      <Field label="Contraseña" name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={72}
        hint="Al menos 10 caracteres. Mejor una frase que solo vos recuerdes." />
      <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
        <input type="checkbox" name="accept_legal" required className="mt-0.5 size-5" />
        <span>
          Acepto los <a href="/terminos" target="_blank" rel="noopener" className="underline underline-offset-4">términos y condiciones</a> y
          la <a href="/privacidad" target="_blank" rel="noopener" className="underline underline-offset-4">política de privacidad</a>.
        </span>
      </label>
      <Captcha resetKey={state} />
      <FormMessage state={state} />
      <SubmitButton pendingText="Creando tu cuenta…">Crear cuenta</SubmitButton>
      <p className="text-center text-sm text-muted-foreground">
        ¿Ya tenés cuenta? <Link href={`/ingresar${q(next)}`} className={link}>Ingresá</Link>
      </p>
    </form>
  );
}

export function RecoverForm() {
  const [state, action] = useActionState<AuthFormState, FormData>(clientRecoverAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Email" name="email" type="email" autoComplete="email" required />
      <Captcha resetKey={state} />
      <FormMessage state={state} />
      {!state?.ok && <SubmitButton pendingText="Enviando…">Enviarme el link</SubmitButton>}
      <Link href="/ingresar" className={`${link} text-center`}>Volver a ingresar</Link>
    </form>
  );
}

export function NewPasswordForm() {
  const [state, action] = useActionState<AuthFormState, FormData>(clientNewPasswordAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Contraseña nueva" name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={72}
        hint="Al menos 10 caracteres." />
      <Field label="Repetila" name="confirm" type="password" autoComplete="new-password" required />
      <FormMessage state={state} />
      <SubmitButton pendingText="Guardando…">Guardar contraseña</SubmitButton>
    </form>
  );
}
