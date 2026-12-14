/**
 * El DNI tal como lo usan el padron de las mesas y su pantalla: solo digitos,
 * sin ceros a la izquierda. Lo comparten `scripts/cargar-padron.ts` y
 * `src/app/admin/mesa/operaciones.ts`: si uno normalizara distinto que el otro,
 * el hash no coincidiria y la persona "no figuraria".
 *
 * Devuelve null si no es un DNI: menos de 6 digitos o mas de 8 (en el padron
 * entregado hay 240 documentos con 4, 5, 10, 11 o 12 digitos, que no se cargan).
 */
export function dniDeMesa(crudo: string): string | null {
  const digitos = crudo.replace(/\D/g, "").replace(/^0+/, "");
  return digitos.length >= 6 && digitos.length <= 8 ? digitos : null;
}
