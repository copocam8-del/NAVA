"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton, type FormState } from "@/components/form/form";
import { useOnline } from "@/components/form/use-online";
import {
  removeFactorAction, signOutOthersAction, startEnrollAction, verifyCodeAction, verifyEnrollAction, type EnrollState,
} from "@/app/mfa-actions";

/**
 * Pantallas de la verificación en dos pasos (Sprint 10 · §5). Mismas para el panel de los
 * barberías y para NAVA Admin.
 */

const codeProps = {
  name: "code", inputMode: "numeric" as const, autoComplete: "one-time-code", pattern: "[0-9 ]{6,7}", maxLength: 7,
  required: true, className: "h-12 text-center text-2xl tracking-[0.4em] tabular-nums",
};

/** Clave en grupos de 4 para copiarla a mano. */
const groups = (s: string) => s.replace(/(.{4})/g, "$1 ").trim();

/** Registrar un celular: explicación → QR y clave → primer código. */
export function MfaEnroll({ next, first }: { next: string; first: boolean }) {
  const [start, startAction] = useActionState<EnrollState, FormData>(startEnrollAction, undefined);
  // El estado inicial de useActionState se fija en el primer render (sin QR todavía): el QR y la clave
  // salen siempre de `start`, y `verify` solo trae el resultado del código.
  const [verify, verifyAction] = useActionState<EnrollState, FormData>(verifyEnrollAction, undefined);
  const online = useOnline();
  const current = start;

  if (!current?.factorId) {
    return (
      <form action={startAction} className="flex flex-col gap-4">
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-foreground">
          <li>Bajá en tu celular una app de códigos: <strong>Google Authenticator</strong>, <strong>Microsoft Authenticator</strong> o <strong>1Password</strong> (gratis).</li>
          <li>Tocá «Empezar» y escaneá con la app el código QR que aparece.</li>
          <li>Escribí acá los 6 números que te muestra la app.</li>
        </ol>
        <Field label="Nombre para este celular" name="name" maxLength={40} placeholder={first ? "Mi celular" : "Celular de respaldo"}
          hint="Para reconocerlo si después registrás otro." />
        <FormMessage state={start} />
        {online
          ? <SubmitButton pendingText="Preparando…">Empezar</SubmitButton>
          : <p role="alert" className="text-sm font-medium text-destructive">Necesitás conexión para seguir.</p>}
      </form>
    );
  }

  return (
    <form action={verifyAction} className="flex flex-col gap-4">
      <input type="hidden" name="factor_id" value={current.factorId} />
      <input type="hidden" name="next" value={next} />
      <p className="text-sm text-foreground">Escaneá este código con la app del celular:</p>
      {current.qr && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={current.qr} alt="Código QR para la app de códigos" width={200} height={200}
          className="mx-auto rounded-2xl bg-white p-3" />
      )}
      {current.secret && (
        <details className="text-sm text-muted-foreground">
          <summary className="min-h-11 cursor-pointer py-2 text-foreground">¿No podés escanearlo? Escribí esta clave en la app</summary>
          <code className="block select-all break-all rounded-xl bg-[#121110]/80 p-3 font-mono text-base text-foreground">{groups(current.secret)}</code>
        </details>
      )}
      <Field label="Código de 6 números" {...codeProps} />
      <FormMessage state={verify && (!verify.factorId || verify.factorId === current.factorId) ? verify : undefined} />
      <SubmitButton pendingText="Confirmando…">Confirmar</SubmitButton>
    </form>
  );
}

/** El código de cada ingreso. */
export function MfaVerify({ next }: { next: string }) {
  const [state, action] = useActionState<FormState, FormData>(verifyCodeAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <Field label="Código de 6 números" hint="Abrí la app de códigos de tu celular (la de NAVA)." autoFocus {...codeProps} />
      <FormMessage state={state} />
      <SubmitButton pendingText="Confirmando…">Confirmar</SubmitButton>
    </form>
  );
}

/** Quitar un celular. */
export function RemoveFactorForm({ id, required }: { id: string; required: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(removeFactorAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="factor_id" value={id} />
      <input type="hidden" name="required" value={required ? "1" : "0"} />
      <SubmitButton variant="outline" pendingText="Quitando…">Quitar este celular</SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}

/** Cerrar sesión en los otros dispositivos. */
export function SignOutOthersForm() {
  const [state, action] = useActionState<FormState, FormData>(signOutOthersAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-2">
      <SubmitButton variant="outline" pendingText="Cerrando…">Cerrar sesión en los otros dispositivos</SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}
