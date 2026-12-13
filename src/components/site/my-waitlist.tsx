import { formatDayShort } from "@/lib/booking-format";
import { serverSupabase } from "@/lib/supabase/server";
import { leaveWaitlistAction } from "@/app/sites/[site]/waitlist-actions";

type Entry = { id: string; day: string; service_name: string; professional_name: string | null; notified_count: number };

/**
 * Lista de espera del cliente en esta barbería (en «Mis turnos»). Solo los días que no pasaron.
 * Si la base todavía no tiene la lista de espera, no se muestra nada.
 */
export async function MyWaitlist({ slug }: { slug: string }) {
  const supabase = await serverSupabase();
  const { data, error } = await supabase.rpc("my_waitlist", { p_slug: slug });
  if (error || !data || (data as Entry[]).length === 0) return null;
  const entries = data as Entry[];
  return (
    <section aria-labelledby="lista-espera" className="flex flex-col gap-3">
      <h2 id="lista-espera" className="text-[1.06rem] font-semibold text-foreground">Lista de espera</h2>
      <p className="text-sm text-muted-foreground">Si se libera un horario, te avisamos por email. Lo reserva la primera que llega.</p>
      <ul className="flex flex-col divide-y rounded-xl border">
        {entries.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <span className="flex flex-col gap-0.5">
              <span className="font-medium text-foreground">{e.service_name} · {e.professional_name ?? "cualquiera"}</span>
              <span className="text-sm text-muted-foreground">
                {formatDayShort(e.day)}{e.notified_count > 0 ? ` · te avisamos ${e.notified_count === 1 ? "una vez" : `${e.notified_count} veces`}` : ""}
              </span>
            </span>
            <form action={leaveWaitlistAction}>
              <input type="hidden" name="id" value={e.id} />
              <button type="submit" className="min-h-11 rounded-full border border-[#434140] px-4 text-sm text-foreground hover:bg-[#201f1d]">
                Salir de la lista
              </button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}
