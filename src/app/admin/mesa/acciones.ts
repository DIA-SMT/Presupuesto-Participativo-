"use server";

import { resumenDeError } from "@/lib/errores-base";
import { exigirAdmin } from "../comun";
import { controlarDni, type ResultadoMesa } from "./operaciones";

/** Consulta o registra un DNI en la mesa: la cuenta de mesa, o de moderador para arriba. */
export async function controlarDniEnMesa(
  _previo: ResultadoMesa | null,
  formulario: FormData,
): Promise<ResultadoMesa> {
  const sesion = await exigirAdmin("mesa", { permitirMesa: true });
  // El lector queda por encima de la mesa en la jerarquia, pero no escribe.
  if (!sesion || sesion.rol === "lector") {
    return {
      ok: false,
      error: "Tu sesión no tiene permisos para registrar votantes. Si se cerró, volvé a ingresar.",
    };
  }

  const campos: Record<string, string> = {};
  for (const clave of ["dni", "distrito", "modo", "autoriza"]) {
    const valor = formulario.get(clave);
    if (typeof valor === "string") campos[clave] = valor;
  }

  try {
    return await controlarDni(campos, sesion);
  } catch (causa) {
    // Sin el DNI en el registro: solo el resumen del error.
    console.error("[admin] controlarDniEnMesa fallo", resumenDeError(causa));
    return { ok: false, error: "No se pudo consultar. Probá de nuevo en un momento." };
  }
}
