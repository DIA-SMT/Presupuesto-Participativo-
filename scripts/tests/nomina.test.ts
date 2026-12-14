/**
 * La carga de la nomina de la votacion: toma las propuestas del sitio que
 * corresponden, crea las de papel, integra las repetidas y no toca el resto.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { cargarMinimo, crearBaseDePrueba, crearIdea, type BaseDePrueba } from "./apoyo-base";

let base: BaseDePrueba;
let edicionId: number;
let nomina: typeof import("../nomina");

const NOMINA = {
  fuente: "registro de prueba",
  opciones: [
    {
      distrito: 1,
      titulo: "Plaza del barrio Norte",
      referencias: "Calle 1 al 100",
      propuesta: "Juegos, bancos e iluminación en la plaza.",
      beneficios: "Las familias del barrio.",
      presentantes: "Ana Pérez",
      ideaExistente: 1,
      integradas: [2],
    },
    {
      distrito: 2,
      titulo: "Pavimento del pasaje Sur",
      referencias: null,
      propuesta: "Pavimentar dos cuadras del pasaje.",
      beneficios: null,
      presentantes: "Juan Gómez y Rosa Díaz",
      ideaExistente: null,
      integradas: [],
    },
  ],
};

test.before(async () => {
  base = await crearBaseDePrueba("nomina");
  ({ edicionId } = await cargarMinimo(base, { etapa: "evaluacion" }));
  nomina = await import("../nomina");
  const comun = { edicionId, distrito: 1, estado: "pendiente" as const, publicada: false };
  await crearIdea(base, { ...comun, titulo: "una plaza", slug: "una-plaza", numero: 1 });
  await crearIdea(base, { ...comun, titulo: "la misma plaza", slug: "la-misma-plaza", numero: 2 });
  await crearIdea(base, { ...comun, titulo: "otra cosa", slug: "otra-cosa", numero: 3 });
});

test.after(async () => {
  await base.cerrar();
});

async function estado() {
  const { db, schema } = base;
  const filas = await db.select().from(schema.ideas);
  return new Map(filas.map((f) => [f.numero, f]));
}

test("la simulacion muestra el plan y no escribe", async () => {
  const pasos = await nomina.aplicarNomina(NOMINA, false);
  assert.deepEqual(pasos.map((p) => [p.accion, p.numero, p.integradas]), [
    ["tomar", 1, [2]],
    ["crear", 4, []],
  ]);
  const ideas = await estado();
  assert.equal(ideas.size, 3);
  assert.equal(ideas.get(1)?.estado, "pendiente");
});

test("la carga deja la nomina factible y publicada, integra la repetida y no toca el resto", async () => {
  await nomina.aplicarNomina(NOMINA, true);
  const ideas = await estado();
  const plaza = ideas.get(1)!;
  assert.equal(plaza.titulo, "Plaza del barrio Norte");
  assert.equal(plaza.tituloOriginal, "una plaza");
  assert.equal(plaza.slug, "una-plaza");
  assert.equal(plaza.estado, "factible");
  assert.equal(plaza.publicada, true);

  const repetida = ideas.get(2)!;
  assert.equal(repetida.estado, "integrado");
  assert.equal(repetida.integradaEnId, plaza.id);
  assert.ok((repetida.motivoEstado ?? "").length >= 40);

  assert.equal(ideas.get(3)?.estado, "pendiente");
  assert.equal(ideas.get(3)?.publicada, false);

  const nueva = ideas.get(4)!;
  assert.equal(nueva.estado, "factible");
  assert.equal(nueva.publicada, true);
  assert.equal(nueva.canal, "asamblea");
  assert.equal(nueva.ubicacionAproximada, true);
  assert.equal(nueva.autorNombre, "Juan Gómez y Rosa Díaz");

  const { db, schema } = base;
  const revisiones = await db.select().from(schema.revisiones);
  const nota = revisiones.find((r) => r.ideaId === plaza.id && r.accion === "correccion")?.nota ?? "";
  assert.match(nota, /Título: una plaza/);
  assert.equal(revisiones.filter((r) => r.ideaId === nueva.id && r.accion === "alta").length, 1);
});

test("correrla de nuevo no duplica ni cambia nada", async () => {
  const pasos = await nomina.aplicarNomina(NOMINA, true);
  assert.deepEqual(pasos.map((p) => p.accion), ["ya-estaba", "ya-estaba"]);
  assert.equal((await estado()).size, 4);
});

test("una propuesta en dos opciones se rechaza antes de escribir", async () => {
  const mala = { ...NOMINA, opciones: [NOMINA.opciones[0], { ...NOMINA.opciones[1], ideaExistente: 1 }] };
  await assert.rejects(() => nomina.aplicarNomina(mala, true), /aparece en dos opciones/);
});
