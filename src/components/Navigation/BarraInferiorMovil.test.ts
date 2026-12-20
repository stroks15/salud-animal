import { describe, it, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BarraInferiorMovil,
  DESTINOS_BARRA,
  seccionActivaBarra,
  seccionesVisiblesBarra,
} from './BarraInferiorMovil';

describe('seccionActivaBarra', () => {
  it('marca Pacientes y Caja por módulo, sin importar el submódulo', () => {
    expect(seccionActivaBarra('pacientes', 'ficha-pacientes')).toBe('pacientes');
    expect(seccionActivaBarra('pacientes', 'tutores')).toBe('pacientes');
    expect(seccionActivaBarra('cobros', 'nueva-facturacion')).toBe('caja');
    expect(seccionActivaBarra('cobros', 'caja-pos')).toBe('caja');
  });

  it('distingue Agenda de Clínica por submódulo (comparten módulo)', () => {
    expect(seccionActivaBarra('clinica', 'calendario-clinica')).toBe('agenda');
    expect(seccionActivaBarra('clinica', 'fichas-medicas')).toBe('clinica');
    expect(seccionActivaBarra('clinica', 'vacunas')).toBe('clinica');
  });

  it('marca Más cuando el módulo activo no está en la barra', () => {
    expect(seccionActivaBarra('inventario', 'productos-fisicos')).toBe('mas');
    expect(seccionActivaBarra('whatsapp', 'bandeja')).toBe('mas');
    expect(seccionActivaBarra('finanzas', 'resumen')).toBe('mas');
  });

  it('los destinos apuntan a módulos/submódulos reales del sistema', () => {
    expect(DESTINOS_BARRA.pacientes).toEqual({
      modulo: 'pacientes',
      submodulo: 'ficha-pacientes',
    });
    expect(DESTINOS_BARRA.agenda).toEqual({
      modulo: 'clinica',
      submodulo: 'calendario-clinica',
    });
    expect(DESTINOS_BARRA.caja.modulo).toBe('cobros');
  });
});

describe('seccionesVisiblesBarra', () => {
  it('sin lista de permisos muestra las cinco secciones', () => {
    expect(seccionesVisiblesBarra()).toEqual([
      'pacientes',
      'clinica',
      'caja',
      'agenda',
      'mas',
    ]);
  });

  it('oculta secciones sin permiso y siempre deja Más', () => {
    expect(seccionesVisiblesBarra(['pacientes', 'clinica'])).toEqual([
      'pacientes',
      'clinica',
      'agenda',
      'mas',
    ]);
    expect(seccionesVisiblesBarra([])).toEqual(['mas']);
  });
});

describe('BarraInferiorMovil (render)', () => {
  it('es solo móvil, marca la activa con aria-current y navega al tocar', async () => {
    const contenedor = document.createElement('div');
    document.body.appendChild(contenedor);
    const raiz = createRoot(contenedor);
    const navegaciones: [string, string][] = [];
    let aperturasMas = 0;

    await act(async () => {
      raiz.render(
        React.createElement(BarraInferiorMovil, {
          moduloActivo: 'clinica',
          submoduloActivo: 'calendario-clinica',
          alNavegar: (modulo, submodulo) => navegaciones.push([modulo, submodulo]),
          alAbrirMas: () => {
            aperturasMas += 1;
          },
        })
      );
    });

    const nav = contenedor.querySelector('nav');
    expect(nav?.getAttribute('aria-label')).toBe('Navegación principal');
    expect(nav?.className).toContain('md:hidden');

    const botones = Array.from(contenedor.querySelectorAll('button'));
    expect(botones.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Ir a Pacientes',
      'Ir a Clínica',
      'Ir a Caja',
      'Ir a Agenda',
      'Más módulos',
    ]);
    // Agenda activa (clinica + calendario), las demás no.
    expect(botones[3].getAttribute('aria-current')).toBe('page');
    expect(botones[1].getAttribute('aria-current')).toBeNull();

    await act(async () => {
      botones[2].click();
      botones[4].click();
    });
    expect(navegaciones).toEqual([['cobros', 'nueva-facturacion']]);
    expect(aperturasMas).toBe(1);

    await act(async () => raiz.unmount());
    contenedor.remove();
  });
});
