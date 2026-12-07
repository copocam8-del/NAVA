"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { currentStudio } from "@/lib/request";
import { publicSupabase } from "@/lib/supabase/public";

/**
 * Baja de los emails «Te extrañamos» (se toca el botón; abrir el link no da de baja, así los
 * antivirus de correo que abren los links solos no la hacen). La barbería sale del host.
 */
export async function unsubscribeWinbackAction(formData: FormData): Promise<void> {
  const studio = await currentStudio();
  const token = z.uuid().safeParse(formData.get("t"));
  if (!studio || !token.success) redirect("/emails/baja?estado=invalido");
  const { data, error } = await publicSupabase().rpc("unsubscribe_winback", { p_slug: studio.slug, p_token: token.data });
  if (error) {
    console.error("unsubscribe_winback", error.code);
    redirect("/emails/baja?estado=error");
  }
  redirect(data ? "/emails/baja?estado=listo" : "/emails/baja?estado=invalido");
}
