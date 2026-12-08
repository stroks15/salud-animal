/**
 * Exportación de datos a CSV compatible con Excel.
 *
 * - Encabezados en español (los define cada vista con `CsvColumn`).
 * - Escapado RFC 4180: comas, comillas dobles y saltos de línea.
 * - BOM UTF-8 (U+FEFF) al inicio para que Excel muestre bien los acentos.
 * - Montos en MXN como números, sin símbolo de moneda dentro de la celda,
 *   para que Excel los pueda sumar; el encabezado aclara "(MXN)".
 * - Sin dependencias nuevas: CSV plano.
 */

export interface CsvColumn<T> {
  /** Encabezado que verá el usuario en Excel. */
  header: string;
  /** Valor de la celda. `null` / `undefined` se exportan como celda vacía. */
  value: (row: T) => string | number | boolean | null | undefined;
}

/** Carácter BOM UTF-8 para que Excel interprete bien los acentos. */
export const CSV_BOM = '\uFEFF';

/**
 * Escapa una celda según RFC 4180: si contiene coma, comilla doble o
 * salto de línea, se envuelve entre comillas dobles y cada comilla
 * interna se duplica.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Convierte un arreglo de objetos a texto CSV (sin BOM).
 * Con un arreglo vacío devuelve solo la fila de encabezados.
 * Usa CRLF como separador de filas, el formato que Excel espera.
 */
export function rowsToCsv<T>(columns: CsvColumn<T>[], rows: T[]): string {
  const headerLine = columns.map((c) => escapeCsvCell(c.header)).join(',');
  const lines = rows.map((row) =>
    columns.map((c) => escapeCsvCell(c.value(row))).join(',')
  );
  return [headerLine, ...lines].join('\r\n');
}

/** Texto CSV completo, con BOM UTF-8 al inicio, listo para descargar. */
export function buildCsvContent<T>(columns: CsvColumn<T>[], rows: T[]): string {
  return CSV_BOM + rowsToCsv(columns, rows);
}

/** Fecha local en formato YYYY-MM-DD, para el nombre del archivo. */
export function todayFileDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Nombre de archivo `base-YYYY-MM-DD.csv`, p. ej. `pacientes-2026-12-08.csv`. */
export function buildCsvFilename(base: string, date: Date = new Date()): string {
  return `${base}-${todayFileDate(date)}.csv`;
}

/**
 * Descarga el contenido CSV como archivo en el navegador.
 * Solo funciona en el navegador (crea un Blob y un enlace temporal).
 */
export function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Atajo completo: construye el CSV (con BOM) y lo descarga con un nombre
 * que incluye la fecha del día. Devuelve el nombre del archivo generado.
 */
export function exportToCsv<T>(base: string, columns: CsvColumn<T>[], rows: T[]): string {
  const filename = buildCsvFilename(base);
  downloadCsv(filename, buildCsvContent(columns, rows));
  return filename;
}
