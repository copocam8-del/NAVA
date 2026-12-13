import { catalogPhotoUrl } from "@/lib/catalog-photo";
import type { PublicCatalog } from "@/lib/studio";

/**
 * Barberos en el inicio del sitio de la barbería (los servicios están en /servicios, como `pantallas-2`).
 */
export function BarbersSection({ catalog }: { catalog: PublicCatalog }) {
  return (
    <>
      {catalog.professionals.length > 0 && (
        <section aria-labelledby="barberos" className="flex flex-col gap-3">
          <h2 id="barberos" className="text-[1.06rem] font-semibold text-foreground">
            Barberos
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {catalog.professionals.map((p) => {
              const photo = catalogPhotoUrl(p.photo_path);
              const services = p.service_ids.map((id) => catalog.services.find((s) => s.id === id)?.name).filter(Boolean);
              return (
                <li key={p.id} className="glass flex gap-3 rounded-[1.25rem] p-4">
                  {photo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={photo} alt={`Foto de ${p.display_name}`} className="size-16 shrink-0 rounded-full object-cover" />
                  ) : (
                    <span aria-hidden className="flex size-16 shrink-0 items-center justify-center rounded-full border border-[#42403e] bg-[radial-gradient(circle_at_30%_25%,#564a41,#201e1c)] text-xl font-medium text-[#ebddd3]">
                      {p.display_name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="font-medium text-card-foreground">{p.display_name}</span>
                    {p.bio && <p className="text-sm text-muted-foreground">{p.bio}</p>}
                    {services.length > 0 && <p className="text-sm text-muted-foreground">{services.join(" · ")}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
