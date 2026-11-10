/* eslint-disable @next/next/no-img-element */

/*
 * Logo oficial de MineBlast Control.
 * - tono "oscuro": versión para fondos oscuros (montaña y MINE en gris claro).
 * - tono "claro": versión original para fondos blancos (documentos y PDF).
 */
export function Logo({
  variante = "completo",
  tono = "oscuro",
  className,
  alto,
}: {
  variante?: "completo" | "isotipo";
  tono?: "oscuro" | "claro";
  className?: string;
  alto?: number;
}) {
  const archivo = `/marca/${variante === "completo" ? "logo" : "isotipo"}-${tono}.png`;
  return (
    <img
      src={archivo}
      alt="MineBlast Control"
      className={className}
      style={alto ? { height: alto, width: "auto" } : undefined}
      draggable={false}
    />
  );
}
