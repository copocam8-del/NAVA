import { BrandLarge, CleoLogo, type BrandInfo } from "@/components/cleo/brand";

/**
 * Marco de las pantallas de acceso (ingresar, panel, recuperar, invitación, mis datos y
 * NAVA Admin). Marca: la de la barbería según su configuración (NAVA por defecto) o, en la
 * plataforma, el logo de NAVA con "Admin".
 */
export function AuthShell({
  brand,
  title,
  description,
  children,
}: {
  brand: BrandInfo | "platform";
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="relative isolate flex flex-1 flex-col overflow-x-clip">
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-7 px-[1.4rem] py-10">
        <div className="mx-auto flex w-full flex-col items-center gap-2">
          {brand === "platform" ? (
            <>
              <CleoLogo className="h-auto w-[12rem] max-w-full" />
              <span className="text-xs tracking-[0.35em] text-[#c9bcb2] uppercase">Admin</span>
            </>
          ) : (
            <BrandLarge brand={brand} align="center" fit />
          )}
        </div>
        <section aria-labelledby="auth-title" className="glass flex flex-col gap-5 rounded-[1.4rem] p-6">
          <div className="flex flex-col gap-1.5">
            <h1 id="auth-title" className="font-sans text-[1.75rem] leading-tight font-light text-[#f3e7de]">{title}</h1>
            {description && <div className="text-[0.95rem] text-foreground/85">{description}</div>}
          </div>
          <div className="flex flex-col gap-4">{children}</div>
        </section>
      </main>
    </div>
  );
}
