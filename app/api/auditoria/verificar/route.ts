import { NextRequest, NextResponse } from "next/server";

import { verificarCadena } from "@/lib/auditoria";
import { requerirPermiso } from "@/lib/autorizacion";
import { registrarAuditoria } from "@/lib/cuentas";

/*
 * Verifica que la auditoría no haya sido alterada (cadena de sellos SHA-256).
 * La cabeza de la cadena se escribe también en el registro del servidor
 * (CloudWatch), para tener una copia fuera de la base con la que comparar.
 */
export async function GET(request: NextRequest) {
  const { usuario, respuesta } = await requerirPermiso(request, "VER_AUDITORIA");
  if (respuesta) return respuesta;

  const r = await verificarCadena();
  console.info(`[auditoria] verificación por ${usuario.usuario}: íntegra=${r.integra} sellados=${r.sellados} cabeza=${r.cabeza}`);
  await registrarAuditoria(
    usuario.usuario,
    r.integra ? "VERIFICAR_AUDITORIA" : "AUDITORIA_ALTERADA",
    "AUDITORIA",
    null,
    r.integra
      ? `Cadena íntegra: ${r.sellados} eventos sellados`
      : `Cadena alterada: ${r.alterados.length} modificados, ${r.fuera_de_cadena.length} fuera de cadena, ${r.enlaces_rotos} enlaces rotos`
  );
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}
