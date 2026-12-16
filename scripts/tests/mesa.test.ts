/**
 * El control de las mesas en la votacion presencial: un DNI vota una sola vez
 * y en un solo distrito, figure o no en el padron.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { cargarMinimo, crearBaseDePrueba, type BaseDePrueba } from "./apoyo-base";
import { dniDeMesa } from "../../src/lib/dni-de-mesa";
import { puedeControlarMesa } from "../../src/lib/etapas";

let base: BaseDePrueba;
let edicionId: number;
let mesa: typeof import("../../src/app/admin/mesa/operaciones");
let queries: typeof import("../../src/db/queries");
const SESION = { adminId: null as unknown as number, nombre: "Mesa de prueba" };

test.before(async () => {
  base = await crearBaseDePrueba("mesa");
  ({ edicionId } = await cargarMinimo(base, { etapa: "votacion" }));
  mesa = await import("../../src/app/admin/mesa/operaciones");
  queries = await import("../../src/db/queries");
  const { hashearDni } = await import("../../src/lib/empadronamiento");
  await base.db.insert(base.schema.padron).values({ dniHash: hashearDni("30111222"), circuito: "0005" });
});

test.after(async () => {
  await base.cerrar();
});

test("el DNI de la mesa: solo digitos, sin ceros adelante, de 6 a 8", () => {
  assert.equal(dniDeMesa("30.111.222"), "30111222");
  assert.equal(dniDeMesa("05123456"), "5123456");
  assert.equal(dniDeMesa("12345"), null);
  assert.equal(dniDeMesa("123456789012"), null);
});

test("la mesa registra en evaluacion y en votacion, no antes ni despues", () => {
  assert.equal(puedeControlarMesa("evaluacion").permitido, true);
  assert.equal(puedeControlarMesa("votacion").permitido, true);
  for (const etapa of ["ideas", "seguimiento", "cerrada"] as const) {
    assert.equal(puedeControlarMesa(etapa).permitido, false, etapa);
  }
});

test("consultar no registra; registrar bloquea el segundo intento en otro distrito", async () => {
  const consulta = await mesa.controlarDni({ dni: "30.111.222", distrito: "1", modo: "consultar" }, SESION);
  assert.deepEqual(consulta, { ok: true, estado: "habilitado", cola: "222", enPadron: true });
  const otraVez = await mesa.controlarDni({ dni: "30111222", distrito: "1", modo: "consultar" }, SESION);
  assert.equal(otraVez.ok && otraVez.estado, "habilitado");

  const alta = await mesa.controlarDni({ dni: "30111222", distrito: "1", modo: "registrar" }, SESION);
  assert.equal(alta.ok && alta.estado, "registrado");

  const segundo = await mesa.controlarDni({ dni: "30111222", distrito: "2", modo: "registrar" }, SESION);
  assert.ok(segundo.ok && segundo.estado === "ya_voto");
  assert.equal(segundo.distrito, 1);
});

test("quien no figura en el padron vota solo si la mesa lo autoriza, y queda contado aparte", async () => {
  const consulta = await mesa.controlarDni({ dni: "40999888", distrito: "2", modo: "consultar" }, SESION);
  assert.ok(consulta.ok && consulta.estado === "habilitado");
  assert.equal(consulta.enPadron, false);

  const sinTilde = await mesa.controlarDni({ dni: "40999888", distrito: "2", modo: "registrar" }, SESION);
  assert.equal(sinTilde.ok, false);

  const conTilde = await mesa.controlarDni(
    { dni: "40999888", distrito: "2", modo: "registrar", autoriza: "si" },
    SESION,
  );
  assert.equal(conTilde.ok && conTilde.estado, "registrado");

  const resumen = await queries.getResumenDeMesas(edicionId);
  assert.ok(resumen.padron >= 1);
  assert.deepEqual(resumen.porDistrito, [
    { distrito: 1, votantes: 1, fueraDePadron: 0 },
    { distrito: 2, votantes: 1, fueraDePadron: 1 },
  ]);
});

test("un DNI incompleto o sin distrito no consulta nada", async () => {
  assert.equal((await mesa.controlarDni({ dni: "123", distrito: "1" }, SESION)).ok, false);
  assert.equal((await mesa.controlarDni({ dni: "30111222", distrito: "" }, SESION)).ok, false);
  assert.equal((await mesa.controlarDni({ dni: "30111222", distrito: "21" }, SESION)).ok, false);
});

test("cada distrito tiene su sede, su dia y el horario", async () => {
  const { SEDES_DE_VOTACION, dondeVota, sedesEnRenglones } = await import("../../src/lib/votacion-presencial");
  assert.equal(Object.keys(SEDES_DE_VOTACION).length, 20);
  assert.deepEqual(dondeVota(1), {
    lugar: "Escuela de Comercio N.º 4",
    direccion: "Belisario Roldán 4000",
    dia: "jueves 17 de diciembre de 2026",
    horario: "de 8 a 18 h",
  });
  assert.equal(dondeVota(20)?.dia, "viernes 18 de diciembre de 2026");
  assert.equal(dondeVota(21), null);
  assert.equal(sedesEnRenglones().length, 20);
});
