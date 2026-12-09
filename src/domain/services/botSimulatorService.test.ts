import { describe, it, expect } from 'vitest';
import { BOT_SCENARIOS, runBotSimulation, getBotScenario } from './botSimulatorService';

describe('botSimulatorService', () => {
  it('tiene al menos 8 escenarios realistas', () => {
    expect(BOT_SCENARIOS.length).toBeGreaterThanOrEqual(8);
    const ids = BOT_SCENARIOS.map((s) => s.id);
    expect(ids).toContain('saludo-precios');
    expect(ids).toContain('agendar-cita');
    expect(ids).toContain('consultar-disponibilidad');
    expect(ids).toContain('urgencia-fuera-horario');
    expect(ids).toContain('cancelar-cita');
    expect(ids).toContain('reprogramar-cita');
    expect(ids).toContain('mascota-en-cirugia');
    expect(ids).toContain('vacunas-pendientes');
  });

  it('getBotScenario encuentra un escenario por id', () => {
    expect(getBotScenario('agendar-cita')?.title).toContain('Agendar');
    expect(getBotScenario('inexistente')).toBeUndefined();
  });

  it('saludo y precios: el bot responde precios y servicios sin agendar nada', () => {
    const result = runBotSimulation(getBotScenario('saludo-precios')!);
    expect(result.transcript).toHaveLength(6);
    expect(result.transcript[1].text).toContain('asistente virtual');
    expect(result.transcript[3].text).toContain('precios');
    expect(result.transcript[5].text).toContain('servicios');
    expect(result.effects.completedBooking).toBeUndefined();
  });

  it('agendar cita: completa el flujo y devuelve la cita para crearla en la agenda', () => {
    const result = runBotSimulation(getBotScenario('agendar-cita')!);
    expect(result.effects.completedBooking).toEqual({
      petName: 'Luna',
      reason: 'Revisión general',
      date: '2026-12-09',
      time: '10:00',
    });
    const lastBot = result.transcript[result.transcript.length - 1];
    expect(lastBot.text).toContain('cita quedó agendada');
    expect(lastBot.text).toContain('Luna');
  });

  it('consultar disponibilidad: muestra los huecos libres sin el horario ocupado', () => {
    const result = runBotSimulation(getBotScenario('consultar-disponibilidad')!);
    const reply = result.transcript[1].text;
    expect(reply).toContain('09/12/2026');
    expect(reply).toContain('08:00');
    expect(reply).toContain('11:00');
    expect(reply).not.toContain('10:00,');
  });

  it('urgencia: detecta la urgencia y marca el efecto', () => {
    const result = runBotSimulation(getBotScenario('urgencia-fuera-horario')!);
    expect(result.effects.isUrgent).toBe(true);
    expect(result.transcript[1].text).toContain('urgencia');
    expect(result.transcript[1].text).toContain('55 7958 0706');
  });

  it('cancelar cita: cancela la cita existente tras confirmar', () => {
    const result = runBotSimulation(getBotScenario('cancelar-cita')!);
    expect(result.transcript[1].text).toContain('¿Cancelo esta cita?');
    expect(result.effects.cancelledAppointmentId).toBe('app-sim-1');
    expect(result.transcript[3].text).toContain('quedó cancelada');
  });

  it('reprogramar cita: mueve la cita al jueves 10 de diciembre a las 11:00', () => {
    const result = runBotSimulation(getBotScenario('reprogramar-cita')!);
    expect(result.effects.rescheduledAppointment).toEqual({
      id: 'app-sim-1',
      date: '2026-12-10',
      time: '11:00',
    });
    expect(result.transcript[result.transcript.length - 1].text).toContain('reprogramada');
  });

  it('mascota en cirugía: responde el estado de recuperación de Max', () => {
    const result = runBotSimulation(getBotScenario('mascota-en-cirugia')!);
    const reply = result.transcript[3].text;
    expect(reply).toContain('Max');
    expect(reply).toContain('En recuperación');
  });

  it('vacunas pendientes: responde el semáforo de Rocky', () => {
    const result = runBotSimulation(getBotScenario('vacunas-pendientes')!);
    const reply = result.transcript[3].text;
    expect(reply).toContain('Rocky');
    expect(reply).toContain('Rabia');
    expect(reply).toContain('Vencido');
  });

  it('respuesta a recordatorio: CONFIRMAR confirma la cita', () => {
    const result = runBotSimulation(getBotScenario('respuesta-recordatorio')!);
    expect(result.effects.confirmedAppointmentId).toBe('app-sim-1');
    expect(result.effects.reminderAction).toBe('confirmar');
    expect(result.transcript[1].text).toContain('confirmada');
  });
});
