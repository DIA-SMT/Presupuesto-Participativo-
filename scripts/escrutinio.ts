/**
 * Carga del escrutinio de la votacion presencial (diciembre de 2026): el voto
 * fue en papel, en urnas, y el programa conto las boletas por fuera del sitio.
 * Lo usa `scripts/cargar-escrutinio.ts`.
 *
 * Por cada distrito:
 *  - guarda en `ideas.votos` los votos de cada proyecto de la boleta;
 *  - proclama ganador al mas votado, con su fila "proclamacion" en
 *    `revisiones` (la misma que deja `proclamarGanador` en el panel). Con un
 *    empate en el primer puesto no proclama nadie: el desempate lo define el
 *    reglamento, no este script.
 *
 * Exige que el escrutinio nombre TODOS los proyectos votables de la edicion
 * activa y nada mas, y que no haya ganadores proclamados: es una carga de una
 * sola vez, no una correccion. Los votos en blanco y nulos no tienen columna:
 * se muestran en el resumen y quedan en la nota de la proclamacion.
 * Todo va en una transaccion; la simulacion recorre el mismo camino y se deshace.
 */
import { and, eq } from "drizzle-orm";
import { db } from "../src/db";
import { distritos, ediciones, ideas, revisiones } from "../src/db/schema";
import { puedeProclamar } from "../src/lib/etapas";

export type DistritoDeEscrutinio = {
  distrito: number;
  /** null cuando la planilla del programa deja la celda vacia. */
  blanco: number | null;
  nulo: number | null;
  proyectos: { numero: number; votos: number }[];
};

export type Escrutinio = { fuente: string; distritos: DistritoDeEscrutinio[] };

export type ResultadoDeDistrito = {
  distrito: number;
  validos: number;
  ganador: { numero: number; titulo: string; votos: number } | null;
  segundo: number | null;
  empate: boolean;
};

export const AUTOR_DEL_ESCRUTINIO = "Dirección de IA (carga del escrutinio pedida por el equipo)";

function esCantidad(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0;
}

function validar(escrutinio: Escrutinio) {
  const vistosDistritos = new Set<number>();
  const vistos = new Set<number>();
  for (const d of escrutinio.distritos) {
    if (!Number.isInteger(d.distrito) || d.distrito < 1 || d.distrito > 20) throw new Error(`Distrito invalido: ${d.distrito}`);
    if (vistosDistritos.has(d.distrito)) throw new Error(`Distrito repetido: ${d.distrito}`);
    vistosDistritos.add(d.distrito);
    if (d.blanco !== null && !esCantidad(d.blanco)) throw new Error(`Blancos invalidos en el distrito ${d.distrito}`);
    if (d.nulo !== null && !esCantidad(d.nulo)) throw new Error(`Nulos invalidos en el distrito ${d.distrito}`);
    if (d.proyectos.length === 0) throw new Error(`El distrito ${d.distrito} no tiene proyectos.`);
    for (const p of d.proyectos) {
      if (!Number.isInteger(p.numero)) throw new Error(`Numero de proyecto invalido en el distrito ${d.distrito}`);
      if (!esCantidad(p.votos)) throw new Error(`Votos invalidos para P${p.numero}`);
      if (vistos.has(p.numero)) throw new Error(`El proyecto P${p.numero} aparece dos veces.`);
      vistos.add(p.numero);
    }
  }
}

export async function aplicarEscrutinio(
  escrutinio: Escrutinio,
  escribir: boolean,
): Promise<ResultadoDeDistrito[]> {
  validar(escrutinio);
  const SIMULACION = Symbol("simulacion");
  let resultados: ResultadoDeDistrito[] = [];
  try {
    await db.transaction(async (tx) => {
      resultados = [];
      const [edicion] = await tx
        .select({ id: ediciones.id, etapa: ediciones.etapa })
        .from(ediciones)
        .where(eq(ediciones.activa, true))
        .for("no key update", { of: ediciones });
      if (!edicion) throw new Error("No hay una edicion activa.");
      const porEtapa = puedeProclamar(edicion.etapa);
      if (!porEtapa.permitido) throw new Error(porEtapa.motivo);

      const filas = await tx
        .select({
          id: ideas.id,
          numero: ideas.numero,
          titulo: ideas.titulo,
          estado: ideas.estado,
          publicada: ideas.publicada,
          ganador: ideas.ganador,
          distrito: distritos.numero,
        })
        .from(ideas)
        .innerJoin(distritos, eq(distritos.id, ideas.distritoId))
        .where(eq(ideas.edicionId, edicion.id))
        .for("update", { of: ideas });

      const proclamados = filas.filter((f) => f.ganador);
      if (proclamados.length > 0) {
        throw new Error(
          `Ya hay ganadores proclamados (${proclamados.map((f) => `P${f.numero}`).join(", ")}): el escrutinio se carga una sola vez.`,
        );
      }
      const votables = filas.filter((f) => f.estado === "factible" && f.publicada);
      const porNumero = new Map(votables.map((f) => [f.numero, f]));
      const nombrados = new Set(escrutinio.distritos.flatMap((d) => d.proyectos.map((p) => p.numero)));
      const faltan = votables.filter((f) => f.numero === null || !nombrados.has(f.numero));
      if (faltan.length > 0) {
        throw new Error(`El escrutinio no trae estos proyectos de la boleta: ${faltan.map((f) => `P${f.numero}`).join(", ")}`);
      }

      const ahora = new Date();
      for (const d of [...escrutinio.distritos].sort((a, b) => a.distrito - b.distrito)) {
        const proyectos = d.proyectos.map((p) => {
          const fila = porNumero.get(p.numero);
          if (!fila) throw new Error(`P${p.numero} no es un proyecto de la boleta (factible y publicado).`);
          if (fila.distrito !== d.distrito) {
            throw new Error(`P${p.numero} es del distrito ${fila.distrito}, no del ${d.distrito}.`);
          }
          return { ...fila, votos: p.votos };
        });
        const orden = [...proyectos].sort((a, b) => b.votos - a.votos);
        const validos = orden.reduce((suma, p) => suma + p.votos, 0);
        const [primero, segundo] = orden;
        const empate = segundo !== undefined && segundo.votos === primero.votos;

        for (const p of proyectos) {
          await tx.update(ideas).set({ votos: p.votos, updatedAt: ahora }).where(eq(ideas.id, p.id));
        }
        if (!empate && primero.votos > 0) {
          await tx
            .update(ideas)
            .set({ estado: "ganador", ganador: true, estadoActualizadoEn: ahora, updatedAt: ahora })
            .where(and(eq(ideas.id, primero.id), eq(ideas.ganador, false)));
          const otros = [
            d.blanco !== null ? `${d.blanco} en blanco` : null,
            d.nulo !== null ? `${d.nulo} nulos` : null,
          ].filter(Boolean);
          await tx.insert(revisiones).values({
            ideaId: primero.id,
            adminId: null,
            adminNombre: AUTOR_DEL_ESCRUTINIO,
            accion: "proclamacion",
            estadoAnterior: primero.estado,
            estadoNuevo: "ganador",
            nota:
              `Proyecto más votado del Distrito ${d.distrito} en el escrutinio de las urnas: ${primero.votos} votos` +
              (segundo ? ` (el segundo, ${segundo.votos})` : "") +
              `, sobre ${validos} votos válidos${otros.length ? ` y ${otros.join(" y ")}` : ""}. Fuente: ${escrutinio.fuente}.`,
          });
        }
        resultados.push({
          distrito: d.distrito,
          validos,
          ganador: empate || primero.votos === 0 ? null : { numero: Number(primero.numero), titulo: primero.titulo, votos: primero.votos },
          segundo: segundo?.votos ?? null,
          empate,
        });
      }
      if (!escribir) throw SIMULACION;
    });
  } catch (causa) {
    if (causa !== SIMULACION) throw causa;
  }
  return resultados;
}
