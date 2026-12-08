"use client";

import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Resultado de una Server Action de formulario. */
export type FormState = { error?: string; ok?: string } | undefined;

export function Field({
  label,
  name,
  hint,
  ...props
}: React.ComponentProps<typeof Input> & { label: string; name: string; hint?: string }) {
  const hintId = hint ? `${name}-hint` : undefined;
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} className="h-11 text-base" aria-describedby={hintId} {...props} />
      {hint && (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

export function SubmitButton({
  children,
  pendingText = "Un momento…",
  variant,
  disabled = false,
}: {
  children: React.ReactNode;
  pendingText?: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    // Texto largo: salta de línea en vez de salirse del botón (en una línea mide lo mismo: 44 px).
    <Button type="submit" size="lg" variant={variant} className="h-auto min-h-11 w-full py-2 whitespace-normal" disabled={pending || disabled} aria-busy={pending}>
      {pending ? pendingText : children}
    </Button>
  );
}

export function FormMessage({ state }: { state: FormState }) {
  if (!state) return null;
  if (state.error) {
    return (
      <p role="alert" className="rounded-2xl border border-[#8d4d49] bg-status-cancel/70 p-3.5 text-status-cancel-foreground text-sm text-destructive">
        {state.error}
      </p>
    );
  }
  if (state.ok) {
    return (
      <p role="status" className="rounded-2xl border border-border bg-[#1a1817]/85 p-3.5 text-sm text-foreground">
        {state.ok}
      </p>
    );
  }
  return null;
}
