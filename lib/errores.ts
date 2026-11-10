/*
 * Detalle técnico de un error para la respuesta HTTP.
 * En producción no se expone (podría revelar SQL, rutas o nombres de
 * tablas); queda solo en el registro del servidor (CloudWatch).
 */
export function detalleError(error: unknown): string | undefined {
  if (process.env.NODE_ENV === "production") return undefined;
  return (error as Error)?.message ?? String(error);
}
