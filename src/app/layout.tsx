import type { Metadata, Viewport } from "next";
import { Geist_Mono, Outfit } from "next/font/google";
import { CleoSvgDefs } from "@/components/cleo/svg-defs";
import "./globals.css";

// Tipografías de NAVA (docs/diseno-plan.md §2). next/font las sirve desde el propio
// dominio: el navegador no le pide nada a Google.
// Una sola letra en toda la app, como `pantallas-2`: Outfit (sin serifa) para títulos, textos, botones y
// formularios. NAVA no usa letra con serifa (lo controla src/lib/no-serif.test.ts).
const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Sin título por defecto: cada sección define el suyo. Así nunca se filtra "NAVA"
// (ni nada genérico) en el título del sitio o el panel de una barbería.
export const metadata: Metadata = {};

export const viewport: Viewport = { themeColor: "#0b0b0a", colorScheme: "dark" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="es-AR"
      // La bienvenida marca data-welcome-seen antes de pintar (welcome.tsx).
      suppressHydrationWarning
      className={`${outfit.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="relative isolate min-h-full flex flex-col">
        <CleoSvgDefs />
        {children}
      </body>
    </html>
  );
}
