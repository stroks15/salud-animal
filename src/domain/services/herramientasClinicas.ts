// Herramientas clínicas sin migración: dosis por peso (ayuda validada),
// caducidad si el dato existe y ticket térmico 58/80 mm en texto.
export interface DosisCalculada { mgTotales: number; ml?: number; texto: string; }
export function calcularDosisPorPeso(pesoKg: number, mgPorKg: number, concentracionMgMl?: number): DosisCalculada | null {
  if (!(pesoKg > 0) || !(mgPorKg > 0)) return null;
  const mg = Math.round(pesoKg * mgPorKg * 100) / 100;
  const ml = concentracionMgMl && concentracionMgMl > 0 ? Math.round((mg / concentracionMgMl) * 100) / 100 : undefined;
  return { mgTotales: mg, ml, texto: `${mg} mg totales (${mgPorKg} mg/kg × ${pesoKg} kg)${ml !== undefined ? ` = ${ml} ml a ${concentracionMgMl} mg/ml` : ''}. Verificar antes de recetar.` };
}
export type EstadoCaducidad = 'vencido' | 'por_vencer' | 'vigente' | 'sin_dato';
export function estadoCaducidad(fechaCaducidad: string | undefined, hoy: string, diasAviso = 30): EstadoCaducidad {
  if (!fechaCaducidad) return 'sin_dato';
  const dias = Math.round((Date.parse(fechaCaducidad) - Date.parse(hoy)) / 86400000);
  if (Number.isNaN(dias)) return 'sin_dato';
  return dias < 0 ? 'vencido' : dias <= diasAviso ? 'por_vencer' : 'vigente';
}
export function anchoTicket(anchoMm: 58 | 80): number { return anchoMm === 58 ? 32 : 48; }
export function formatearTicket(lineas: string[], anchoMm: 58 | 80): string {
  const ancho = anchoTicket(anchoMm);
  return lineas.flatMap((linea) => {
    if (linea.length <= ancho) return [linea];
    const partes: string[] = []; let resto = linea;
    while (resto.length > ancho) { const corte = resto.lastIndexOf(' ', ancho); const i = corte > 8 ? corte : ancho; partes.push(resto.slice(0, i).trim()); resto = resto.slice(i).trim(); }
    if (resto) partes.push(resto);
    return partes;
  }).join('\n');
}
export function aCsv(filas: Array<Record<string, string | number>>): string {
  if (!filas.length) return '';
  const cols = Object.keys(filas[0]);
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  return [cols.map(esc).join(','), ...filas.map((f) => cols.map((c) => esc(f[c] ?? '')).join(','))].join('\n');
}
