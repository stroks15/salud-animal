import { describe, it, expect } from 'vitest';
import {
  CSV_BOM,
  escapeCsvCell,
  rowsToCsv,
  buildCsvContent,
  todayFileDate,
  buildCsvFilename,
} from './csvExport';

interface FilaPrueba {
  nombre: string;
  notas: string | null;
  monto: number;
}

const columnas = [
  { header: 'Nombre', value: (r: FilaPrueba) => r.nombre },
  { header: 'Notas', value: (r: FilaPrueba) => r.notas },
  { header: 'Monto (MXN)', value: (r: FilaPrueba) => r.monto },
];

describe('csvExport', () => {
  describe('escapeCsvCell', () => {
    it('deja intacto el texto simple sin caracteres especiales', () => {
      expect(escapeCsvCell('Luna')).toBe('Luna');
      expect(escapeCsvCell(1500)).toBe('1500');
      expect(escapeCsvCell(true)).toBe('true');
    });

    it('envuelve entre comillas el texto con comas', () => {
      expect(escapeCsvCell('Pérez, Juan')).toBe('"Pérez, Juan"');
    });

    it('duplica las comillas internas y envuelve la celda', () => {
      expect(escapeCsvCell('Dijo "hola"')).toBe('"Dijo ""hola"""');
    });

    it('envuelve entre comillas el texto con saltos de línea', () => {
      expect(escapeCsvCell('línea uno\nlínea dos')).toBe('"línea uno\nlínea dos"');
      expect(escapeCsvCell('línea uno\rlínea dos')).toBe('"línea uno\rlínea dos"');
    });

    it('devuelve celda vacía para null y undefined', () => {
      expect(escapeCsvCell(null)).toBe('');
      expect(escapeCsvCell(undefined)).toBe('');
    });
  });

  describe('rowsToCsv', () => {
    it('usa los encabezados en español y una fila por objeto', () => {
      const csv = rowsToCsv(columnas, [
        { nombre: 'Luna', notas: 'Tranquila', monto: 350 },
        { nombre: 'Max', notas: null, monto: 0 },
      ]);
      expect(csv).toBe(
        'Nombre,Notas,Monto (MXN)\r\nLuna,Tranquila,350\r\nMax,,0'
      );
    });

    it('escapa comas, comillas y saltos de línea dentro de las celdas', () => {
      const csv = rowsToCsv(columnas, [
        { nombre: 'Pérez, Juan', notas: 'Dijo "miau"\ny se fue', monto: 1200.5 },
      ]);
      expect(csv).toBe(
        'Nombre,Notas,Monto (MXN)\r\n"Pérez, Juan","Dijo ""miau""\ny se fue",1200.5'
      );
    });

    it('con un arreglo vacío devuelve solo la fila de encabezados', () => {
      expect(rowsToCsv(columnas, [])).toBe('Nombre,Notas,Monto (MXN)');
    });

    it('mantiene los montos como números sin símbolo de moneda', () => {
      const csv = rowsToCsv(columnas, [{ nombre: 'Luna', notas: '', monto: 1500 }]);
      expect(csv).toContain(',1500');
      expect(csv).not.toContain('$');
    });
  });

  describe('buildCsvContent', () => {
    it('antepone el BOM UTF-8 para que Excel abra bien los acentos', () => {
      const content = buildCsvContent(columnas, [
        { nombre: 'Ámbar', notas: 'Vacunación', monto: 200 },
      ]);
      expect(content.startsWith(CSV_BOM)).toBe(true);
      expect(content.charCodeAt(0)).toBe(0xfeff);
      expect(content).toContain('Ámbar');
    });

    it('con un arreglo vacío devuelve BOM más los encabezados', () => {
      expect(buildCsvContent(columnas, [])).toBe(`${CSV_BOM}Nombre,Notas,Monto (MXN)`);
    });
  });

  describe('todayFileDate y buildCsvFilename', () => {
    it('formatea la fecha local como YYYY-MM-DD', () => {
      expect(todayFileDate(new Date(2026, 11, 8))).toBe('2026-12-08');
      expect(todayFileDate(new Date(2026, 0, 5))).toBe('2026-01-05');
    });

    it('genera el nombre de archivo con base y fecha', () => {
      expect(buildCsvFilename('pacientes', new Date(2026, 11, 8))).toBe(
        'pacientes-2026-12-08.csv'
      );
    });
  });
});
