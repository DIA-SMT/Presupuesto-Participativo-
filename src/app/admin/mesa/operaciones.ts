/**
 * Control de la votacion presencial: la mesa escribe el DNI y el sistema dice
 * si la persona puede votar o si ya voto, y deja registrado que voto. El voto
 * en si es en papel: aca no se guarda a quien.
 *
 * Dos pasos a proposito ("consultar" y despues "registrar"): con uno solo, un
 * DNI mal tipeado dejaba marcada como votante a otra persona.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { constanciasDeVoto, distritos, ediciones, padron } from "@/db/schema";
import { dniDeMesa } from "@/lib/dni-de-mesa";
import { hashearDni } from "@/lib/empadronamiento";
import { puedeControlarMesa } from "@/lib/etapas";

export type ResultadoMesa =
  | { ok: false; error: string }
  /** Puede votar; todavia no quedo registrado. */
  | { ok: true; estado: "habilitado"; cola: string; enPadron: boolean }
  /** Quedo registrado recien: se le entrega la boleta. */
  | { ok: true; estado: "registrado"; cola: string; enPadron: boolean; distrito: number }
  /** Ya habia votado: no se entrega boleta. */
  | { ok: true; estado: "ya_voto"; cola: string; distrito: number; cuando: string };

function cuandoEnTucuman(fecha: Date): string {
  return fecha.toLocaleString("es-AR", {
    timeZone: "America/Argentina/Tucuman",
    day: "numeric",
    month: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export async function controlarDni(
  campos: Record<string, string>,
  sesion: { adminId: number; nombre: string },
): Promise<ResultadoMesa> {
  const dni = dniDeMesa(campos.dni ?? "");
  if (!dni) return { ok: false, error: "Escribí el DNI completo, solo los números (entre 6 y 8)." };
  const numeroDistrito = Number(campos.distrito);
  if (!Number.isInteger(numeroDistrito) || numeroDistrito < 1 || numeroDistrito > 20) {
    return { ok: false, error: "Elegí el distrito de esta mesa." };
  }
  const registrar = campos.modo === "registrar";
  const cola = dni.slice(-3);
  const dniHash = hashearDni(dni);

  return db.transaction(async (tx): Promise<ResultadoMesa> => {
    const [edicion] = await tx
      .select({ id: ediciones.id, etapa: ediciones.etapa })
      .from(ediciones)
      .where(eq(ediciones.activa, true))
      .limit(1);
    if (!edicion) return { ok: false, error: "No hay una votación en curso." };
    const porEtapa = puedeControlarMesa(edicion.etapa);
    if (!porEtapa.permitido) return { ok: false, error: porEtapa.motivo };

    const [distrito] = await tx
      .select({ id: distritos.id })
      .from(distritos)
      .where(eq(distritos.numero, numeroDistrito))
      .limit(1);
    if (!distrito) return { ok: false, error: "Ese distrito no existe." };

    const yaVoto = async (): Promise<ResultadoMesa | null> => {
      const [previa] = await tx
        .select({ numero: distritos.numero, cuando: constanciasDeVoto.createdAt })
        .from(constanciasDeVoto)
        .innerJoin(distritos, eq(distritos.id, constanciasDeVoto.distritoId))
        .where(
          and(eq(constanciasDeVoto.edicionId, edicion.id), eq(constanciasDeVoto.dniHash, dniHash)),
        )
        .limit(1);
      if (!previa) return null;
      return {
        ok: true,
        estado: "ya_voto",
        cola,
        distrito: previa.numero,
        cuando: cuandoEnTucuman(previa.cuando),
      };
    };

    const previa = await yaVoto();
    if (previa) return previa;

    const [fila] = await tx
      .select({ dniHash: padron.dniHash })
      .from(padron)
      .where(eq(padron.dniHash, dniHash))
      .limit(1);
    const enPadron = Boolean(fila);

    if (!registrar) return { ok: true, estado: "habilitado", cola, enPadron };

    if (!enPadron && campos.autoriza !== "si") {
      return {
        ok: false,
        error:
          "Ese DNI no figura en el padrón. Para registrarlo, tildá que la mesa revisó el documento y autoriza el voto.",
      };
    }

    // Dos mesas con el mismo DNI al mismo tiempo: gana una y la otra ve "ya votó".
    const nuevas = await tx
      .insert(constanciasDeVoto)
      .values({
        edicionId: edicion.id,
        dniHash,
        dniCola: cola,
        distritoId: distrito.id,
        enPadron,
        adminId: sesion.adminId,
        adminNombre: sesion.nombre,
      })
      .onConflictDoNothing()
      .returning({ id: constanciasDeVoto.id });
    if (nuevas.length === 0) {
      return (await yaVoto()) ?? { ok: false, error: "No se pudo registrar. Probá de nuevo." };
    }
    return { ok: true, estado: "registrado", cola, enPadron, distrito: numeroDistrito };
  });
}
