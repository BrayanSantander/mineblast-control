import type { MetadataRoute } from "next";

/* Permite instalar MineBlast Control en la tablet como aplicación (PWA). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MineBlast Control · Holesteck",
    short_name: "MineBlast",
    description: "Control de vales, despacho e inventario de explosivos — Mina Tránsito",
    start_url: "/inicio",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#0d1117",
    theme_color: "#0d1117",
    lang: "es-CL",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
