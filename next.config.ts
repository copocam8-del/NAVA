import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // cacheComponents queda desactivado a propósito: el sitio y el panel de cada barbería
  // dependen del host, la base y la sesión en cada request, y así una barbería inexistente
  // devuelve 404 real y las redirecciones de login son HTTP (307), no del navegador.
  // Ojo: Next anuncia que en la próxima versión mayor esta opción deja de existir.
  experimental: {
    // Fotos de hasta 10 MB (se comprimen en el servidor, Sprint 10 · §12) + el formulario multipart.
    serverActions: { bodySizeLimit: "11mb" },
  },
  // Archivos estáticos (no pasan por el proxy, que pone el resto de los encabezados de seguridad).
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ] }];
  },
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
