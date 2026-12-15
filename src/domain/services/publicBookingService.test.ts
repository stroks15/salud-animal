import { describe, it, expect, vi } from 'vitest';
import {
  isPublicBookingEnabled,
  normalizePhoneMX,
  isValidPhoneMX,
  formatPhoneMX,
  todayInMexicoCity,
  addDaysIso,
  minBookingDate,
  maxBookingDate,
  validateBookingDate,
  validateBookingTime,
  normalizeHora,
  isSlotInPast,
  canModifyAppointment,
  validatePublicBookingInput,
  validatePublicEmergencyInput,
  hasFieldErrors,
  createIdempotencyKey,
  buildAppointmentManagePath,
  buildAppointmentManageUrl,
  parseAppointmentTokenFromPath,
  mapPublicBookingError,
  PublicBookingError,
  fetchPublicAvailability,
  createPublicAppointment,
  fetchPublicAppointment,
  cancelPublicAppointment,
  reschedulePublicAppointment,
  registerPublicEmergency,
  type PublicBookingInput,
  type PublicBookingRpcClient,
} from './publicBookingService';

// Lunes 14 de diciembre de 2026, 10:00 en Ciudad de México (UTC-6).
const NOW = new Date('2026-12-14T16:00:00Z');

function validInput(overrides: Partial<PublicBookingInput> = {}): PublicBookingInput {
  return {
    tutorNombre: 'María López',
    tutorTelefono: '55 1234 5678',
    mascotaNombre: 'Rocky',
    especie: 'Perro',
    raza: 'Pug',
    motivo: 'Consulta general y vacuna',
    fecha: '2026-12-15', // martes
    hora: '10:00',
    honeypot: '',
    aceptaPrivacidad: true,
    ...overrides,
  };
}

function mockClient(
  handler: (fn: string, params: Record<string, unknown>) => { data: unknown; error: unknown }
): PublicBookingRpcClient & { rpc: ReturnType<typeof vi.fn> } {
  const rpc = vi.fn(async (fn: string, params: Record<string, unknown>) => handler(fn, params));
  return { rpc } as PublicBookingRpcClient & { rpc: ReturnType<typeof vi.fn> };
}

describe('feature flag VITE_PUBLIC_BOOKING_ENABLED', () => {
  it("solo 'true' enciende el portal", () => {
    expect(isPublicBookingEnabled('true')).toBe(true);
    expect(isPublicBookingEnabled(' true ')).toBe(true);
    expect(isPublicBookingEnabled('false')).toBe(false);
    expect(isPublicBookingEnabled('1')).toBe(false);
    expect(isPublicBookingEnabled('')).toBe(false);
    expect(isPublicBookingEnabled(undefined)).toBe(false);
  });
});

describe('teléfono mexicano', () => {
  it('normaliza formatos comunes a 10 dígitos', () => {
    expect(normalizePhoneMX('55 1234 5678')).toBe('5512345678');
    expect(normalizePhoneMX('+52 55 1234 5678')).toBe('5512345678');
    expect(normalizePhoneMX('5215512345678')).toBe('5512345678');
    expect(normalizePhoneMX('(55) 1234-5678')).toBe('5512345678');
    expect(normalizePhoneMX('123')).toBe('');
    expect(normalizePhoneMX('')).toBe('');
    expect(normalizePhoneMX(null)).toBe('');
  });

  it('valida 10 dígitos con lada plausible', () => {
    expect(isValidPhoneMX('55 7958 0706')).toBe(true);
    expect(isValidPhoneMX('1234567890')).toBe(false); // empieza con 1
    expect(isValidPhoneMX('551234567')).toBe(false);
    expect(isValidPhoneMX('55-ABCD-5678')).toBe(false);
  });

  it('formatea para lectura', () => {
    expect(formatPhoneMX('5579580706')).toBe('55 7958 0706');
    expect(formatPhoneMX('+525579580706')).toBe('55 7958 0706');
  });
});

describe('fechas en America/Mexico_City', () => {
  it('hoy se calcula en la zona de la clínica, no en UTC', () => {
    // 05:30 UTC = 23:30 del día anterior en Ciudad de México.
    expect(todayInMexicoCity(new Date('2026-12-15T05:30:00Z'))).toBe('2026-12-14');
    expect(todayInMexicoCity(NOW)).toBe('2026-12-14');
  });

  it('mínimo hoy y máximo hoy + 30 días', () => {
    expect(minBookingDate(NOW)).toBe('2026-12-14');
    expect(maxBookingDate(NOW)).toBe('2027-01-13');
    expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('rechaza pasado, domingo y fechas fuera del horizonte', () => {
    expect(validateBookingDate('2026-12-14', NOW)).toBeNull(); // hoy, lunes
    expect(validateBookingDate('2026-12-15', NOW)).toBeNull(); // martes
    expect(validateBookingDate('2026-12-13', NOW)).toMatch(/ya pasó/); // domingo pasado
    expect(validateBookingDate('2026-12-20', NOW)).toMatch(/domingos/); // domingo futuro
    expect(validateBookingDate('2027-01-14', NOW)).toMatch(/30 días/);
    expect(validateBookingDate('', NOW)).toMatch(/Elige el día/);
    expect(validateBookingDate('15/12/2026', NOW)).toMatch(/no es válida/);
    expect(validateBookingDate('2026-02-30', NOW)).toMatch(/no es válida/);
  });

  it('horario: 08:00 a 18:00 último inicio, en punto o y media', () => {
    expect(validateBookingTime('08:00')).toBeNull();
    expect(validateBookingTime('18:00')).toBeNull();
    expect(validateBookingTime('10:30')).toBeNull();
    expect(validateBookingTime('07:30')).toMatch(/08:00 a 19:00/);
    expect(validateBookingTime('18:30')).toMatch(/última cita inicia a las 18:00/);
    expect(validateBookingTime('19:00')).toMatch(/08:00 a 19:00/);
    expect(validateBookingTime('10:15')).toMatch(/en punto o y media/);
    expect(validateBookingTime('')).toMatch(/Elige un horario/);
  });

  it('normaliza horas con segundos', () => {
    expect(normalizeHora('08:00:00')).toBe('08:00');
    expect(normalizeHora('8:30')).toBe('08:30');
    expect(normalizeHora('25:00')).toBe('');
  });

  it('detecta horarios de hoy que ya pasaron', () => {
    // NOW = 10:00 en Ciudad de México.
    expect(isSlotInPast('2026-12-14', '09:30', NOW)).toBe(true);
    expect(isSlotInPast('2026-12-14', '10:00', NOW)).toBe(true);
    expect(isSlotInPast('2026-12-14', '10:30', NOW)).toBe(false);
    expect(isSlotInPast('2026-12-15', '08:00', NOW)).toBe(false);
  });

  it('cancelar/reagendar hasta 2 horas antes, límite exacto incluido', () => {
    // Cita miércoles 16 dic 10:00; 08:00 exactas = 2 h antes.
    expect(canModifyAppointment('2026-12-16', '10:00', new Date('2026-12-16T14:00:00Z'))).toBe(true);
    expect(canModifyAppointment('2026-12-16', '10:00', new Date('2026-12-16T14:01:00Z'))).toBe(false);
    expect(canModifyAppointment('2026-12-15', '10:00', NOW)).toBe(true);
    expect(canModifyAppointment('2026-12-14', '11:00', NOW)).toBe(false); // falta 1 h
    expect(canModifyAppointment('no-es-fecha', '10:00', NOW)).toBe(false);
  });
});

describe('validación del formulario público', () => {
  it('acepta una solicitud completa', () => {
    expect(hasFieldErrors(validatePublicBookingInput(validInput(), NOW))).toBe(false);
  });

  it('marca campos faltantes en español', () => {
    const errors = validatePublicBookingInput(
      validInput({
        tutorNombre: ' ',
        tutorTelefono: '123',
        mascotaNombre: '',
        especie: '',
        motivo: '',
        fecha: '2026-12-20', // domingo
        hora: '',
        aceptaPrivacidad: false,
      }),
      NOW
    );
    expect(errors.tutorNombre).toBeTruthy();
    expect(errors.tutorTelefono).toMatch(/10 dígitos/);
    expect(errors.mascotaNombre).toBeTruthy();
    expect(errors.especie).toBeTruthy();
    expect(errors.motivo).toBeTruthy();
    expect(errors.fecha).toMatch(/domingos/);
    expect(errors.hora).toBeTruthy();
    expect(errors.aceptaPrivacidad).toMatch(/privacidad/);
  });

  it('el honeypot lleno bloquea sin dar pistas', () => {
    const errors = validatePublicBookingInput(validInput({ honeypot: 'http://spam' }), NOW);
    expect(errors.formulario).toBeTruthy();
    expect(Object.keys(errors)).toEqual(['formulario']);
  });

  it('rechaza un horario de hoy que ya pasó', () => {
    const errors = validatePublicBookingInput(
      validInput({ fecha: '2026-12-14', hora: '09:00' }),
      NOW
    );
    expect(errors.hora).toMatch(/ya pasó/);
  });

  it('valida el formulario de urgencia', () => {
    expect(
      hasFieldErrors(
        validatePublicEmergencyInput({
          tutorNombre: 'María López',
          tutorTelefono: '5512345678',
          mascotaNombre: 'Rocky',
          descripcion: 'No puede respirar bien',
          aceptaPrivacidad: true,
        })
      )
    ).toBe(false);
    const errors = validatePublicEmergencyInput({
      tutorNombre: '',
      tutorTelefono: 'x',
      mascotaNombre: '',
      descripcion: '',
      honeypot: 'bot',
      aceptaPrivacidad: false,
    });
    expect(errors.formulario).toBeTruthy();
  });
});

describe('idempotencia y enlace de gestión', () => {
  it('usa crypto.randomUUID cuando existe', () => {
    const fake = { randomUUID: () => 'uuid-fijo', getRandomValues: vi.fn() };
    expect(createIdempotencyKey(fake as unknown as Crypto)).toBe('uuid-fijo');
  });

  it('cae a un UUID v4 manual si no hay randomUUID', () => {
    const fake = {
      randomUUID: undefined,
      getRandomValues: (arr: Uint8Array) => {
        arr.fill(7);
        return arr;
      },
    };
    const key = createIdempotencyKey(fake as unknown as Crypto);
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('genera claves distintas en cada llamada real', () => {
    expect(createIdempotencyKey()).not.toBe(createIdempotencyKey());
  });

  it('construye y lee la ruta /cita/<token>', () => {
    expect(buildAppointmentManagePath('abc123')).toBe('/cita/abc123');
    expect(buildAppointmentManageUrl('abc123', 'https://ejemplo.mx/')).toBe(
      'https://ejemplo.mx/cita/abc123'
    );
    expect(parseAppointmentTokenFromPath('/cita/abc123')).toBe('abc123');
    expect(parseAppointmentTokenFromPath('/cita/abc123/')).toBe('abc123');
    expect(parseAppointmentTokenFromPath('/agendar')).toBe('');
    expect(parseAppointmentTokenFromPath('/cita/')).toBe('');
  });
});

describe('errores RPC en español amable', () => {
  it('traduce los casos conocidos sin exponer el mensaje crudo', () => {
    expect(mapPublicBookingError({ message: 'horario ocupado' }).message).toMatch(/acaba de ocuparse/);
    expect(mapPublicBookingError({ message: 'domingo cerrado' }).message).toMatch(/lunes a sábado/);
    expect(mapPublicBookingError({ message: 'faltan menos de 2 horas' }).message).toMatch(/2 horas/);
    expect(mapPublicBookingError({ message: 'token no encontrado' }).message).toMatch(
      /No encontramos una cita/
    );
    expect(mapPublicBookingError({ message: 'rate limit exceeded' }).message).toMatch(/muchas solicitudes/);
    expect(mapPublicBookingError(new Error('Failed to fetch'))).toBeInstanceOf(PublicBookingError);
    expect(mapPublicBookingError(new Error('Failed to fetch')).message).toMatch(/conexión/);
  });

  it('el error genérico no filtra detalles internos', () => {
    const mapped = mapPublicBookingError({
      message: 'duplicate key value violates unique constraint "salud_animal_citas_pkey"',
      code: '23505',
    });
    expect(mapped.message).not.toMatch(/constraint|pkey/);
  });
});

describe('llamadas RPC (mock, sin red)', () => {
  it('disponibilidad: mapea filas y ordena por hora', async () => {
    const client = mockClient(() => ({
      data: [
        { hora: '10:00:00', disponible: false },
        { hora: '08:00:00', disponible: true },
        { hora: '09:00', disponible: true },
      ],
      error: null,
    }));
    const slots = await fetchPublicAvailability('2026-12-15', client);
    expect(client.rpc).toHaveBeenCalledWith('salud_animal_disponibilidad_publica', {
      p_fecha: '2026-12-15',
    });
    expect(slots).toEqual([
      { hora: '08:00', disponible: true },
      { hora: '09:00', disponible: true },
      { hora: '10:00', disponible: false },
    ]);
  });

  it('agendar: envía parámetros exactos y mapea la confirmación', async () => {
    const client = mockClient(() => ({
      data: [
        {
          cita_id: 'cita-1',
          folio: 'SA-1001',
          fecha: '2026-12-15',
          hora: '10:00:00',
          estado: 'confirmada',
          token: 'token-secreto',
        },
      ],
      error: null,
    }));
    const confirmation = await createPublicAppointment(validInput(), 'llave-1', client);
    expect(client.rpc).toHaveBeenCalledWith('salud_animal_agendar_cita_publica', {
      p_tutor_nombre: 'María López',
      p_tutor_telefono: '5512345678',
      p_mascota_nombre: 'Rocky',
      p_especie: 'Perro',
      p_raza: 'Pug',
      p_motivo: 'Consulta general y vacuna',
      p_fecha: '2026-12-15',
      p_hora: '10:00',
      p_idempotency_key: 'llave-1',
    });
    expect(confirmation.folio).toBe('SA-1001');
    expect(confirmation.hora).toBe('10:00');
    expect(confirmation.managePath).toBe('/cita/token-secreto');
  });

  it('agendar sin raza envía null y acepta respuesta como objeto', async () => {
    const client = mockClient(() => ({
      data: { cita_id: 'c2', folio: 'SA-1002', fecha: '2026-12-15', hora: '11:00', estado: 'confirmada', token: 't2' },
      error: null,
    }));
    await createPublicAppointment(validInput({ raza: '  ' }), 'llave-2', client);
    expect(client.rpc.mock.calls[0][1].p_raza).toBeNull();
  });

  it('consultar, cancelar y reagendar usan token + teléfono normalizado', async () => {
    const client = mockClient((fn) => {
      if (fn === 'salud_animal_consultar_cita_publica') {
        return {
          data: {
            folio: 'SA-1001',
            tutor_nombre: 'María López',
            mascota_nombre: 'Rocky',
            especie: 'Perro',
            raza: 'Pug',
            motivo: 'Vacuna',
            fecha: '2026-12-15',
            hora: '10:00:00',
            estado: 'confirmada',
            puede_modificar: true,
          },
          error: null,
        };
      }
      if (fn === 'salud_animal_cancelar_cita_publica') {
        return { data: { folio: 'SA-1001', estado: 'cancelada' }, error: null };
      }
      return {
        data: { folio: 'SA-1001', fecha: '2026-12-16', hora: '12:00:00', estado: 'confirmada' },
        error: null,
      };
    });

    const cita = await fetchPublicAppointment('token-secreto', '+52 55 1234 5678', client);
    expect(cita.mascotaNombre).toBe('Rocky');
    expect(cita.puedeModificar).toBe(true);
    expect(client.rpc).toHaveBeenCalledWith('salud_animal_consultar_cita_publica', {
      p_token: 'token-secreto',
      p_telefono: '5512345678',
    });

    const cancelada = await cancelPublicAppointment('token-secreto', '5512345678', '  ', client);
    expect(cancelada.estado).toBe('cancelada');
    expect(client.rpc).toHaveBeenCalledWith('salud_animal_cancelar_cita_publica', {
      p_token: 'token-secreto',
      p_telefono: '5512345678',
      p_motivo: null,
    });

    const reagendada = await reschedulePublicAppointment(
      'token-secreto',
      '5512345678',
      '2026-12-16',
      '12:00',
      client
    );
    expect(reagendada).toEqual({
      folio: 'SA-1001',
      fecha: '2026-12-16',
      hora: '12:00',
      estado: 'confirmada',
    });
  });

  it('consultar sin resultados da un mensaje que no confirma el token', async () => {
    const client = mockClient(() => ({ data: [], error: null }));
    await expect(fetchPublicAppointment('x', '5512345678', client)).rejects.toThrow(
      /No encontramos una cita/
    );
  });

  it('registrar urgencia mapea la alerta creada', async () => {
    const client = mockClient(() => ({
      data: { alerta_id: 'alerta-1', estado: 'nueva' },
      error: null,
    }));
    const result = await registerPublicEmergency(
      {
        tutorNombre: 'María López',
        tutorTelefono: '55 1234 5678',
        mascotaNombre: 'Rocky',
        descripcion: 'Vomita y no come',
        aceptaPrivacidad: true,
      },
      client
    );
    expect(result).toEqual({ alertaId: 'alerta-1', estado: 'nueva' });
    expect(client.rpc).toHaveBeenCalledWith('salud_animal_registrar_urgencia_publica', {
      p_tutor_nombre: 'María López',
      p_tutor_telefono: '5512345678',
      p_mascota_nombre: 'Rocky',
      p_descripcion: 'Vomita y no come',
    });
  });

  it('un error de la RPC se convierte en PublicBookingError amable', async () => {
    const client = mockClient(() => ({
      data: null,
      error: { message: 'horario ocupado por otra cita', code: 'P0001' },
    }));
    await expect(createPublicAppointment(validInput(), 'llave-3', client)).rejects.toThrow(
      /acaba de ocuparse/
    );
  });
});
