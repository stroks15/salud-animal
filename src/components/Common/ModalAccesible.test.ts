import { describe, it, expect, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ModalAccesible, siguienteIndiceFoco } from './ModalAccesible';
import { MenuDesplegable } from './MenuDesplegable';

describe('siguienteIndiceFoco (trampa de foco)', () => {
  it('avanza y retrocede envolviendo en los extremos', () => {
    expect(siguienteIndiceFoco(0, 3, false)).toBe(1);
    expect(siguienteIndiceFoco(2, 3, false)).toBe(0);
    expect(siguienteIndiceFoco(0, 3, true)).toBe(2);
    expect(siguienteIndiceFoco(2, 3, true)).toBe(1);
  });

  it('sin foco dentro entra por el extremo correcto; sin elementos, -1', () => {
    expect(siguienteIndiceFoco(-1, 3, false)).toBe(0);
    expect(siguienteIndiceFoco(-1, 3, true)).toBe(2);
    expect(siguienteIndiceFoco(0, 0, false)).toBe(-1);
  });
});

describe('ModalAccesible (render)', () => {
  it('expone role dialog, enfoca lo marcado y Escape cierra', async () => {
    const contenedor = document.createElement('div');
    document.body.appendChild(contenedor);
    const raiz = createRoot(contenedor);
    const alCerrar = vi.fn();

    await act(async () => {
      raiz.render(
        React.createElement(
          ModalAccesible,
          {
            abierto: true,
            alCerrar,
            titulo: 'Eliminar paciente',
            descripcion: 'Esta acción no se puede deshacer.',
            children: null,
          },
          React.createElement(
            'button',
            { type: 'button', 'data-foco-inicial': 'true' },
            'Cancelar'
          ),
          React.createElement('button', { type: 'button' }, 'Eliminar')
        )
      );
    });

    const dialogo = contenedor.querySelector('[role="dialog"]');
    expect(dialogo).not.toBeNull();
    expect(dialogo?.getAttribute('aria-modal')).toBe('true');
    const idTitulo = dialogo?.getAttribute('aria-labelledby');
    expect(document.getElementById(idTitulo ?? '')?.textContent).toBe(
      'Eliminar paciente'
    );
    // Foco inicial en Cancelar, no en la X ni en Eliminar.
    expect(document.activeElement?.textContent).toBe('Cancelar');
    // Botón de cerrar con nombre accesible.
    expect(
      contenedor.querySelector('button[aria-label="Cerrar"]')
    ).not.toBeNull();

    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
    });
    expect(alCerrar).toHaveBeenCalledTimes(1);

    await act(async () => raiz.unmount());
    contenedor.remove();
  });

  it('cerrado no renderiza nada', async () => {
    const contenedor = document.createElement('div');
    document.body.appendChild(contenedor);
    const raiz = createRoot(contenedor);
    await act(async () => {
      raiz.render(
        React.createElement(
          ModalAccesible,
          { abierto: false, alCerrar: () => {}, titulo: 'Oculto', children: null },
          'contenido'
        )
      );
    });
    expect(contenedor.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => raiz.unmount());
    contenedor.remove();
  });
});

describe('MenuDesplegable (Radix)', () => {
  it('el disparador anuncia menú con aria-haspopup y etiqueta', async () => {
    const contenedor = document.createElement('div');
    document.body.appendChild(contenedor);
    const raiz = createRoot(contenedor);
    await act(async () => {
      raiz.render(
        React.createElement(MenuDesplegable, {
          etiquetaBoton: 'Tema de la aplicación: claro. Cambiar tema',
          iconoBoton: 'dark_mode',
          opciones: [
            { id: 'light', etiqueta: 'Modo claro', seleccionado: true },
            { id: 'dark', etiqueta: 'Modo oscuro', seleccionado: false },
          ],
          alSeleccionar: () => {},
        })
      );
    });
    const boton = contenedor.querySelector('button');
    expect(boton?.getAttribute('aria-label')).toContain('Cambiar tema');
    expect(boton?.getAttribute('aria-haspopup')).toBe('menu');
    expect(boton?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => raiz.unmount());
    contenedor.remove();
  });
});
