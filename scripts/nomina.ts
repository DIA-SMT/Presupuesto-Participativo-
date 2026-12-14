/**
 * Carga de la nomina de proyectos que van a votacion desde el registro que
 * consolido el programa por fuera del panel (diciembre de 2026: la evaluacion
 * de factibilidad se hizo en una planilla, con las presentaciones del sitio y
 * las de papel juntas). Lo usa `scripts/cargar-nomina.ts`.
 *
 * Por cada opcion de la nomina:
 *  - si le corresponde una propuesta que ya estaba en el sitio, esa propuesta
 *    pasa a ser el proyecto: conserva su numero, su codigo de seguimiento y su
 *    autor, toma el titulo y los textos oficiales y queda factible y publicada.
 *    Lo que habia escrito el vecino no se pierde: queda en la nota de la
 *    correccion, en `revisiones`;
 *  - si no, se crea (llego en papel), factible y publicada, con el punto en el
 *    centro del distrito marcado como aproximado: la nomina no trae coordenadas;
 *  - las otras propuestas del sitio que pedian la misma obra quedan integradas
 *    en ella, con la devolucion que lee el vecino.
 *
 * Las propuestas del sitio que la nomina no nombra NO se tocan. Volver a
 * correrlo no duplica: una opcion cuyo proyecto ya esta factible se saltea.
 * Todo va en una transaccion y deja su fila en `revisiones`.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "../src/db";
import { distritos, ediciones, ideas, revisiones } from "../src/db/schema";
import { puedeCargarIdea } from "../src/lib/etapas";
import { slugificar } from "../src/lib/texto";

/**
 * El titulo oficial se guarda como viene, sin `normalizarTitulo`: esa limpieza
 * es para lo que tipea un vecino y a la nomina le cambiaba las siglas
 * ("Barrio ATE" quedaba "Barrio Ate").
 */
function tituloOficial(titulo: string): string {
  return titulo.replace(/\s+/g, " ").trim();
}

export type OpcionDeNomina = {
  distrito: number;
  titulo: string;
  /** "Donde queda", o null si la nomina no lo dice. */
  referencias: string | null;
  propuesta: string;
  beneficios: string | null;
  /** Quienes la presentaron. No es publico: va a `autor_nombre` de las nuevas. */
  presentantes: string;
  /** Numero de la propuesta del sitio que pasa a ser este proyecto, o null. */
  ideaExistente: number | null;
  /** Numeros de otras propuestas del sitio que se unifican en este proyecto. */
  integradas: number[];
};

export type Nomina = { fuente: string; opciones: OpcionDeNomina[] };

export type PasoDeNomina = {
  distrito: number;
  titulo: string;
  accion: "crear" | "tomar" | "ya-estaba";
  /** Numero de la idea (el que queda, o el que va a recibir si se crea). */
  numero: number;
  tituloAnterior?: string;
  integradas: number[];
};

export const AUTOR_DE_LA_CARGA = "Dirección de IA (carga de la nómina pedida por el equipo)";

function validar(nomina: Nomina) {
  const vistas = new Set<string>();
  const usadas = new Set<number>();
  for (const o of nomina.opciones) {
    if (!Number.isInteger(o.distrito) || o.distrito < 1 || o.distrito > 20) {
      throw new Error(`Distrito invalido en "${o.titulo}".`);
    }
    if (!o.titulo?.trim() || !o.propuesta?.trim()) throw new Error(`Falta titulo o propuesta (distrito ${o.distrito}).`);
    const clave = `${o.distrito}|${tituloOficial(o.titulo)}`;
    if (vistas.has(clave)) throw new Error(`Opcion repetida: ${clave}`);
    vistas.add(clave);
    for (const n of [o.ideaExistente, ...o.integradas]) {
      if (n === null) continue;
      if (usadas.has(n)) throw new Error(`La propuesta ${n} aparece en dos opciones.`);
      usadas.add(n);
    }
    if (o.integradas.length > 0 && o.ideaExistente === null) {
      throw new Error(`"${o.titulo}" integra propuestas pero no dice en cual.`);
    }
  }
}

/**
 * Arma el plan y, con `escribir`, lo aplica. Sin `escribir` la transaccion se
 * deshace entera: la simulacion recorre el mismo camino que la carga.
 */
export async function aplicarNomina(nomina: Nomina, escribir: boolean): Promise<PasoDeNomina[]> {
  validar(nomina);
  const SIMULACION = Symbol("simulacion");
  let pasos: PasoDeNomina[] = [];
  try {
    await db.transaction(async (tx) => {
      pasos = [];
      const [edicion] = await tx
        .select({ id: ediciones.id, etapa: ediciones.etapa })
        .from(ediciones)
        .where(eq(ediciones.activa, true))
        .for("no key update", { of: ediciones });
      if (!edicion) throw new Error("No hay una edicion activa.");
      const porEtapa = puedeCargarIdea(edicion.etapa);
      if (!porEtapa.permitido) throw new Error(porEtapa.motivo);

      const filasDistrito = await tx
        .select({ id: distritos.id, numero: distritos.numero, lat: distritos.centroideLat, lon: distritos.centroideLon })
        .from(distritos);
      const distritoDe = new Map(filasDistrito.map((d) => [d.numero, d]));
      const ahora = new Date();
      const revision = (ideaId: number, resto: Partial<typeof revisiones.$inferInsert>) =>
        tx.insert(revisiones).values({ ideaId, adminId: null, adminNombre: AUTOR_DE_LA_CARGA, accion: "evaluacion", ...resto });

      for (const o of nomina.opciones) {
        const distrito = distritoDe.get(o.distrito);
        if (!distrito) throw new Error(`El distrito ${o.distrito} no esta en la base.`);
        const titulo = tituloOficial(o.titulo);
        const textos = {
          titulo,
          solucion: o.propuesta.trim(),
          beneficios: o.beneficios?.trim() || null,
          referenciasUbicacion: o.referencias?.trim() || null,
        };
        let ideaId: number;
        let numero: number;
        let paso: PasoDeNomina;

        if (o.ideaExistente !== null) {
          const [previa] = await tx
            .select()
            .from(ideas)
            .where(and(eq(ideas.edicionId, edicion.id), eq(ideas.numero, o.ideaExistente)));
          if (!previa) throw new Error(`No existe la propuesta ${o.ideaExistente} ("${o.titulo}").`);
          if (previa.distritoId !== distrito.id) {
            throw new Error(`La propuesta ${o.ideaExistente} no es del distrito ${o.distrito}.`);
          }
          ideaId = previa.id;
          numero = o.ideaExistente;
          if (previa.estado === "factible" && previa.publicada) {
            paso = { distrito: o.distrito, titulo, accion: "ya-estaba", numero, integradas: [] };
          } else {
            if (previa.estado !== "pendiente") {
              throw new Error(`La propuesta ${numero} esta en "${previa.estado}": la carga solo toma pendientes.`);
            }
            await tx
              .update(ideas)
              .set({
                ...textos,
                referenciasUbicacion: textos.referenciasUbicacion ?? previa.referenciasUbicacion,
                tituloOriginal: previa.tituloOriginal ?? previa.titulo,
                estado: "factible",
                publicada: true,
                estadoActualizadoEn: ahora,
                updatedAt: ahora,
              })
              .where(eq(ideas.id, ideaId));
            await revision(ideaId, {
              accion: "correccion",
              nota:
                `Título y textos reemplazados por los de la nómina (${nomina.fuente}). ` +
                `Lo que había escrito la persona — Título: ${previa.titulo} · Propuesta: ${previa.solucion ?? "(vacío)"} · ` +
                `Beneficios: ${previa.beneficios ?? "(vacío)"}`,
            });
            await revision(ideaId, {
              estadoAnterior: "pendiente",
              estadoNuevo: "factible",
              nota: `Habilitada para la votación según el ${nomina.fuente}.`,
            });
            await revision(ideaId, { accion: "publicacion", nota: "Publicada con la nómina de la votación." });
            paso = { distrito: o.distrito, titulo, accion: "tomar", numero, tituloAnterior: previa.titulo, integradas: [] };
          }
        } else {
          const [igual] = await tx
            .select({ id: ideas.id, numero: ideas.numero })
            .from(ideas)
            .where(and(eq(ideas.edicionId, edicion.id), eq(ideas.distritoId, distrito.id), eq(ideas.titulo, titulo)));
          if (igual) {
            ideaId = igual.id;
            numero = igual.numero ?? 0;
            paso = { distrito: o.distrito, titulo, accion: "ya-estaba", numero, integradas: [] };
          } else {
            const [ultimo] = await tx
              .select({ siguiente: sql<number>`coalesce(max(${ideas.numero}), 0) + 1` })
              .from(ideas)
              .where(eq(ideas.edicionId, edicion.id));
            numero = Number(ultimo?.siguiente ?? 1);
            const base = slugificar(titulo);
            let slug = base;
            for (let sufijo = 2; ; sufijo += 1) {
              const [tomado] = await tx
                .select({ id: ideas.id })
                .from(ideas)
                .where(and(eq(ideas.edicionId, edicion.id), eq(ideas.slug, slug)));
              if (!tomado) break;
              slug = `${base}-${sufijo}`;
            }
            const [creada] = await tx
              .insert(ideas)
              .values({
                edicionId: edicion.id,
                distritoId: distrito.id,
                numero,
                slug,
                ...textos,
                lat: distrito.lat,
                lon: distrito.lon,
                ubicacionAproximada: true,
                estado: "factible",
                publicada: true,
                estadoActualizadoEn: ahora,
                canal: "asamblea",
                canalDetalle: `Formulario en papel. Cargada desde el ${nomina.fuente}.`.slice(0, 200),
                autorNombre: o.presentantes,
                cargadoPor: AUTOR_DE_LA_CARGA,
              })
              .returning({ id: ideas.id });
            ideaId = creada.id;
            await revision(ideaId, {
              accion: "alta",
              estadoNuevo: "factible",
              nota: `Cargada con la nómina de la votación: ${nomina.fuente}. Entra ya evaluada por el programa (factible) y publicada.`,
            });
            paso = { distrito: o.distrito, titulo, accion: "crear", numero, integradas: [] };
          }
        }

        for (const n of o.integradas) {
          const [otra] = await tx
            .select({ id: ideas.id, estado: ideas.estado, distritoId: ideas.distritoId })
            .from(ideas)
            .where(and(eq(ideas.edicionId, edicion.id), eq(ideas.numero, n)));
          if (!otra) throw new Error(`No existe la propuesta ${n} (a integrar en "${o.titulo}").`);
          if (otra.estado === "integrado") continue;
          if (otra.estado !== "pendiente") throw new Error(`La propuesta ${n} esta en "${otra.estado}".`);
          const devolucion = `Se unificó con la propuesta «${titulo}», que pide la misma obra y es la que va a la votación.`;
          await tx
            .update(ideas)
            .set({ estado: "integrado", integradaEnId: ideaId, motivoEstado: devolucion, estadoActualizadoEn: ahora, updatedAt: ahora })
            .where(eq(ideas.id, otra.id));
          await revision(otra.id, { estadoAnterior: "pendiente", estadoNuevo: "integrado", nota: devolucion });
          paso.integradas.push(n);
        }
        pasos.push(paso);
      }
      if (!escribir) throw SIMULACION;
    });
  } catch (causa) {
    if (causa !== SIMULACION) throw causa;
  }
  return pasos;
}
