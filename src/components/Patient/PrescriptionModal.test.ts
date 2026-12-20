import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Patient } from '../../domain/types';

const pdf = vi.hoisted(() => ({
  save: vi.fn(),
  set: vi.fn(),
}));

vi.mock('html2pdf.js', () => ({
  default: vi.fn(() => ({
    set: pdf.set.mockImplementation(() => ({
      from: vi.fn(() => ({ save: pdf.save })),
    })),
  })),
}));

import { PrescriptionModal } from './PrescriptionModal';

const paciente = {
  id: 'pat-1',
  ownerId: 'own-1',
  ownerName: 'María López',
  ownerPhone: '5512345678',
  name: 'Rocky',
  species: 'Canino',
  breed: 'Golden Retriever',
  sex: 'Macho',
  birthDate: '2020-01-01',
  status: 'activo',
  weightKg: 28,
} as unknown as Patient;

async function renderizar(props: Record<string, unknown>) {
  const contenedor = document.createElement('div');
  document.body.appendChild(contenedor);
  const raiz = createRoot(contenedor);
  await act(async () => {
    raiz.render(
      React.createElement(PrescriptionModal, {
        isOpen: true,
        onClose: vi.fn(),
        patient: paciente,
        vetName: 'MVZ. Ana Torres',
        prescriptionText: 'Omeprazol 10 mg cada 24 h por 5 días',
        dateStr: '2026-12-20',
        ...props,
      } as never)
    );
  });
  return { contenedor, raiz };
}

describe('PrescriptionModal: PDF al generar receta', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pdf.save.mockReset().mockResolvedValue(undefined);
    pdf.set.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('con autoPrint genera y descarga el PDF oficial media carta con los datos capturados', async () => {
    const { contenedor, raiz } = await renderizar({
      autoPrint: true,
      sintomas: 'Vómito desde ayer, diagnóstico preliminar: gastritis',
      recomendaciones: 'Dieta blanda por 3 días',
    });

    expect(contenedor.textContent).toContain('Rocky');
    expect(contenedor.textContent).toContain('María López');
    expect(contenedor.textContent).toContain('MVZ. Ana Torres');
    expect(contenedor.textContent).toContain('Vómito desde ayer');
    expect(contenedor.textContent).toContain('Omeprazol 10 mg');
    expect(contenedor.textContent).toContain('Dieta blanda por 3 días');
    expect(pdf.save).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(400);
    });

    expect(pdf.save).toHaveBeenCalledTimes(1);
    expect(pdf.set).toHaveBeenCalledWith(
      expect.objectContaining({
        filename: 'Receta_Rocky.pdf',
        jsPDF: expect.objectContaining({
          format: [215.9, 139.7],
          orientation: 'landscape',
        }),
      })
    );
    expect(contenedor.querySelector('[role="alert"]')).toBeNull();

    await act(async () => raiz.unmount());
  });

  it('sin síntomas ni recomendaciones no inventa esas secciones y sin autoPrint no descarga solo', async () => {
    const { contenedor, raiz } = await renderizar({ autoPrint: false });

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(pdf.save).not.toHaveBeenCalled();
    expect(contenedor.textContent).not.toContain('Síntomas');
    expect(contenedor.textContent).not.toContain('Recomendaciones');
    expect(contenedor.textContent).toContain('Omeprazol 10 mg');

    await act(async () => raiz.unmount());
  });

  it('si el PDF falla avisa claro y reintentar solo regenera el PDF, sin volver a guardar', async () => {
    pdf.save
      .mockReset()
      .mockRejectedValueOnce(new Error('fallo de canvas'))
      .mockResolvedValue(undefined);
    const onSave = vi.fn();
    const onClose = vi.fn();
    const { contenedor, raiz } = await renderizar({
      autoPrint: true,
      sintomas: 'Control con receta',
      onSave,
      onClose,
    });

    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    // Deja correr la promesa rechazada.
    await act(async () => {});

    const alerta = contenedor.querySelector('[role="alert"]');
    expect(alerta?.textContent).toContain('No se pudo generar el PDF de la receta');
    expect(alerta?.textContent).toContain('sin volver a guardar');
    expect(pdf.save).toHaveBeenCalledTimes(1);

    const boton = Array.from(contenedor.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('Descargar PDF')
    );
    expect(boton).toBeDefined();
    await act(async () => {
      boton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {});

    expect(pdf.save).toHaveBeenCalledTimes(2);
    expect(contenedor.querySelector('[role="alert"]')).toBeNull();
    // El reintento no guarda ni cierra: la receta guardada no se duplica.
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => raiz.unmount());
  });
});
