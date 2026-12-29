/**
 * La carga del escrutinio de las urnas: guarda los votos de cada proyecto,
 * proclama al mas votado de cada distrito y se niega ante datos incompletos,
 * un empate o una carga repetida.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { cargarMinimo, crearBaseDePrueba, crearIdea, type BaseDePrueba } from "./apoyo-base";

let base: BaseDePrueba;
let edicionId: number;
let escrutinio: typeof import("../escrutinio");

const ESCRUTINIO = {
  fuente: "planilla de prueba",
  distritos: [
    { distrito: 1, blanco: 2, nulo: null, proyectos: [{ numero: 1, votos: 10 }, { numero: 2, votos: 30 }] },
    { distrito: 2, blanco: 0, nulo: 1, proyectos: [{ numero: 3, votos: 5 }] },
  ],
};

test.before(async () => {
  base = await crearBaseDePrueba("escrutinio");
  ({ edicionId } = await cargarMinimo(base, { etapa: "seguimiento" }));
  escrutinio = await import("../escrutinio");
  await crearIdea(base, { edicionId, distrito: 1, titulo: "plaza", slug: "plaza", numero: 1 });
  await crearIdea(base, { edicionId, distrito: 1, titulo: "cancha", slug: "cancha", numero: 2 });
  await crearIdea(base, { edicionId, distrito: 2, titulo: "pasaje", slug: "pasaje", numero: 3 });
  // No va a la boleta: el escrutinio no la nombra y no se toca.
  await crearIdea(base, { edicionId, distrito: 2, titulo: "otra", slug: "otra", numero: 4, estado: "pendiente", publicada: false });
});

test.after(async () => {
  await base.cerrar();
});

async function ideas() {
  const filas = await base.db
    .select({ numero: base.schema.ideas.numero, votos: base.schema.ideas.votos, ganador: base.schema.ideas.ganador, estado: base.schema.ideas.estado })
    .from(base.schema.ideas)
    .where(eq(base.schema.ideas.edicionId, edicionId));
  return new Map(filas.map((f) => [f.numero, f]));
}

test("rechaza un escrutinio incompleto, de otro distrito o con un empate, sin escribir nada", async () => {
  await assert.rejects(
    escrutinio.aplicarEscrutinio({ ...ESCRUTINIO, distritos: [ESCRUTINIO.distritos[0]] }, true),
    /no trae estos proyectos de la boleta: P3/,
  );
  await assert.rejects(
    escrutinio.aplicarEscrutinio(
      { ...ESCRUTINIO, distritos: [ESCRUTINIO.distritos[0], { ...ESCRUTINIO.distritos[1], distrito: 1 }] },
      true,
    ),
    /Distrito repetido/,
  );
  await assert.rejects(
    escrutinio.aplicarEscrutinio({ ...ESCRUTINIO, distritos: [{ ...ESCRUTINIO.distritos[0], proyectos: [{ numero: 1, votos: 1 }, { numero: 3, votos: 1 }, { numero: 2, votos: 0 }] }] }, true),
    /P3 es del distrito 2/,
  );
  const empatado = await escrutinio.aplicarEscrutinio(
    { ...ESCRUTINIO, distritos: [{ ...ESCRUTINIO.distritos[0], proyectos: [{ numero: 1, votos: 7 }, { numero: 2, votos: 7 }] }, ESCRUTINIO.distritos[1]] },
    false,
  );
  assert.equal(empatado[0].empate, true);
  assert.equal(empatado[0].ganador, null);
  const filas = await ideas();
  assert.ok([...filas.values()].every((f) => f.votos === 0 && !f.ganador));
});

test("la simulacion muestra el resultado y no escribe; la carga guarda votos y proclama", async () => {
  const simulado = await escrutinio.aplicarEscrutinio(ESCRUTINIO, false);
  assert.deepEqual(simulado.map((r) => r.ganador?.numero), [2, 3]);
  assert.equal((await ideas()).get(2)!.votos, 0);

  await escrutinio.aplicarEscrutinio(ESCRUTINIO, true);
  const filas = await ideas();
  assert.deepEqual([filas.get(1)!.votos, filas.get(2)!.votos, filas.get(3)!.votos], [10, 30, 5]);
  assert.equal(filas.get(2)!.ganador, true);
  assert.equal(filas.get(2)!.estado, "ganador");
  assert.equal(filas.get(1)!.ganador, false);
  assert.equal(filas.get(4)!.votos, 0);

  const notas = await base.db.select().from(base.schema.revisiones);
  assert.equal(notas.filter((n) => n.accion === "proclamacion").length, 2);
  assert.match(notas[0].nota ?? "", /30 votos \(el segundo, 10\), sobre 40 votos válidos y 2 en blanco/);
});

test("no se carga dos veces", async () => {
  await assert.rejects(escrutinio.aplicarEscrutinio(ESCRUTINIO, false), /Ya hay ganadores proclamados/);
});
