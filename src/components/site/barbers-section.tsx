import { InitialsAvatar } from "@/components/cleo/ui";
import { catalogPhotoUrl } from "@/lib/catalog-photo";
import type { PublicCatalog } from "@/lib/studio";

/**
 * Barberos en el inicio del sitio (diseño A): rótulo chico y, por barbero, un círculo con filete (su foto si la
 * barbería subió una; si no, sus iniciales en champagne), el nombre y lo que hace.
 */
export function BarbersSection({ catalog }: { catalog: PublicCatalog }) {
  if (catalog.professionals.length === 0) return null;
  return (
    <section aria-labelledby="barberos" className="flex flex-col gap-4">
      <h2 id="barberos" className="site-label">Barberos</h2>
      <ul className="flex flex-col">
        {catalog.professionals.map((p) => {
          const photo = catalogPhotoUrl(p.photo_path);
          const services = p.service_ids.map((id) => catalog.services.find((s) => s.id === id)?.name).filter(Boolean);
          return (
            <li key={p.id} className="flex items-center gap-4 border-b border-[#1f1d1b] py-3.5">
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- foto que subió la barbería (Storage público)
                <img src={photo} alt={`Foto de ${p.display_name}`} className="size-14 shrink-0 rounded-full object-cover" />
              ) : (
                <InitialsAvatar name={p.display_name} className="size-14 text-base" />
              )}
              <div className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
                <span className="text-[1rem] text-foreground">{p.display_name}</span>
                {p.bio && <p className="text-[0.82rem] text-[var(--site-muted)]">{p.bio}</p>}
                {services.length > 0 && <p className="text-[0.82rem] text-[var(--site-muted)]">{services.join(" · ")}</p>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
