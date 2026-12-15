import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  mapInternalAlertRow,
  alertTipoLabel,
  alertEstadoLabel,
  alertPrioridadLabel,
  countNewAlerts,
  sortInternalAlerts,
  isActiveAlert,
  isUrgentAlert,
  formatAlertAge,
  alertPhoneHref,
  alertWhatsappUrl,
  listInternalAlerts,
  countNewInternalAlerts,
  markAlertSeen,
  markAlertAttended,
  markAlertDismissed,
  createPollingRefresher,
  subscribeToInternalAlerts,
  mapInternalAlertsError,
  type InternalAlert,
  type InternalAlertsClient,
  type InternalAlertsQuery,
} from './internalAlertsService';

function makeAlert(overrides: Partial<InternalAlert> = {}): InternalAlert {
  return {
    id: 'alerta-1',
    tipo: 'nueva_cita',
    citaId: 'cita-1',
    titulo: 'Cita nueva',
    descripcion: 'Rocky, martes 10:00',
    prioridad: 'media',
    estado: 'pendiente',
    telefono: '5512345678',
    createdAt: '2026-12-14T16:00:00Z',
    vistaEn: null,
    atendidaEn: null,
    atendidaPor: null,
    ...overrides,
  };
}

/** Query builder falso y encadenable que registra lo que se le pide. */
class FakeQuery implements InternalAlertsQuery {
  calls: Array<[string, ...unknown[]]> = [];
  constructor(private result: { data: unknown; error: unknown; count?: number | null }) {}
  select(...args: unknown[]) {
    this.calls.push(['select', ...args]);
    return this;
  }
  update(...args: unknown[]) {
    this.calls.push(['update', ...args]);
    return this;
  }
  eq(...args: unknown[]) {
    this.calls.push(['eq', ...args]);
    return this;
  }
  in(...args: unknown[]) {
    this.calls.push(['in', ...args]);
    return this;
  }
  order(...args: unknown[]) {
    this.calls.push(['order', ...args]);
    return this;
  }
  limit(...args: unknown[]) {
    this.calls.push(['limit', ...args]);
    return this;
  }
  then<TResult1 = never, TResult2 = never>(
    onfulfilled?:
      | ((value: { data: unknown; error: never; count?: number | null }) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.result as never).then(onfulfilled, onrejected);
  }
}

function fakeClient(query: FakeQuery): InternalAlertsClient & { from: ReturnType<typeof vi.fn> } {
  return {
    from: vi.fn(() => query),
    channel: vi.fn(),
    removeChannel: vi.fn(),
  } as unknown as InternalAlertsClient & { from: ReturnType<typeof vi.fn> };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('mapeo y etiquetas de alertas', () => {
  it('mapea una fila de la tabla a camelCase con valores seguros', () => {
    const alert = mapInternalAlertRow({
      id: 'a1',
      tipo: 'urgencia',
      turno_id: null,
      titulo: 'Urgencia: Rocky',
      mensaje: 'No respira bien',
      severidad: 'CRITICA',
      estado: 'PENDIENTE',
      tutor_telefono: '5512345678',
      created_at: '2026-12-14T16:00:00Z',
      vista_at: null,
      atendida_at: null,
      atendida_por: null,
    });
    expect(alert.prioridad).toBe('critica');
    expect(alert.estado).toBe('pendiente');
    expect(alert.citaId).toBeNull();
    expect(isUrgentAlert(alert)).toBe(true);
    expect(isActiveAlert(alert)).toBe(true);
  });

  it('etiquetas en español, con respaldo para tipos desconocidos', () => {
    expect(alertTipoLabel('urgencia')).toBe('Urgencia');
    expect(alertTipoLabel('cancelacion')).toBe('Cita cancelada');
    expect(alertTipoLabel('recordatorio_vacuna')).toBe('Recordatorio vacuna');
    expect(alertEstadoLabel('vista')).toBe('Vista');
    expect(alertPrioridadLabel('alta')).toBe('Prioridad alta');
    expect(alertPrioridadLabel('rara')).toBe('Prioridad media');
  });

  it('cuenta nuevas y ordena: activas primero, prioridad, recencia', () => {
    const alerts = [
      makeAlert({ id: 'atendida', estado: 'atendida', prioridad: 'alta' }),
      makeAlert({ id: 'vista', estado: 'vista', prioridad: 'alta' }),
      makeAlert({ id: 'nueva-baja', estado: 'pendiente', prioridad: 'baja' }),
      makeAlert({
        id: 'nueva-alta-vieja',
        estado: 'pendiente',
        prioridad: 'alta',
        createdAt: '2026-12-14T15:00:00Z',
      }),
      makeAlert({
        id: 'nueva-alta-nueva',
        estado: 'pendiente',
        prioridad: 'alta',
        createdAt: '2026-12-14T16:30:00Z',
      }),
    ];
    expect(countNewAlerts(alerts)).toBe(3);
    expect(sortInternalAlerts(alerts).map((a) => a.id)).toEqual([
      'nueva-alta-nueva',
      'nueva-alta-vieja',
      'nueva-baja',
      'vista',
      'atendida',
    ]);
  });

  it('antigüedad legible y enlaces de contacto', () => {
    const now = new Date('2026-12-14T17:00:00Z');
    expect(formatAlertAge('2026-12-14T16:59:30Z', now)).toBe('ahora mismo');
    expect(formatAlertAge('2026-12-14T16:45:00Z', now)).toBe('hace 15 min');
    expect(formatAlertAge('2026-12-14T15:00:00Z', now)).toBe('hace 2 h');
    expect(formatAlertAge('2026-12-11T17:00:00Z', now)).toBe('hace 3 días');
    expect(formatAlertAge('', now)).toBe('');
    expect(alertPhoneHref('5512345678')).toBe('tel:+525512345678');
    expect(alertPhoneHref('+52 55 1234 5678')).toBe('tel:+525512345678');
    expect(alertPhoneHref('')).toBe('');
    expect(alertWhatsappUrl('5512345678')).toBe('https://wa.me/525512345678');
  });
});

describe('consultas y cambios de estado (mock, sin red)', () => {
  it('lista alertas ordenadas y filtra activas si se pide', async () => {
    const query = new FakeQuery({
      data: [
        { id: 'b', tipo: 'nueva_cita', titulo: 'B', prioridad: 'baja', estado: 'pendiente', created_at: '2026-12-14T16:00:00Z' },
        { id: 'a', tipo: 'urgencia', titulo: 'A', prioridad: 'alta', estado: 'pendiente', created_at: '2026-12-14T15:00:00Z' },
      ],
      error: null,
    });
    const client = fakeClient(query);
    const alerts = await listInternalAlerts({ soloActivas: true, limite: 20, client });
    expect(client.from).toHaveBeenCalledWith('salud_animal_alertas_internas');
    expect(query.calls).toContainEqual(['in', 'estado', ['pendiente', 'vista']]);
    expect(query.calls).toContainEqual(['limit', 20]);
    expect(alerts.map((a) => a.id)).toEqual(['a', 'b']); // alta antes que baja
  });

  it('cuenta nuevas con count exacto', async () => {
    const query = new FakeQuery({ data: null, error: null, count: 4 });
    const client = fakeClient(query);
    await expect(countNewInternalAlerts(client)).resolves.toBe(4);
    expect(query.calls).toContainEqual(['select', 'id', { count: 'exact', head: true }]);
    expect(query.calls).toContainEqual(['eq', 'estado', 'pendiente']);
  });

  it('marcar vista / atendida / descartada actualiza estado y marcas', async () => {
    const now = new Date('2026-12-14T17:00:00Z');

    const q1 = new FakeQuery({ data: null, error: null });
    await markAlertSeen('a1', fakeClient(q1), now);
    expect(q1.calls).toContainEqual([
      'update',
      { estado: 'vista', vista_at: '2026-12-14T17:00:00.000Z' },
    ]);
    expect(q1.calls).toContainEqual(['eq', 'id', 'a1']);

    const q2 = new FakeQuery({ data: null, error: null });
    // atendida_por es uuid: un nombre visible se guarda como null.
    await markAlertAttended('a1', 'Carlos', fakeClient(q2), now);
    expect(q2.calls).toContainEqual([
      'update',
      { estado: 'atendida', atendida_at: '2026-12-14T17:00:00.000Z', atendida_por: null },
    ]);

    const q3 = new FakeQuery({ data: null, error: null });
    await markAlertDismissed('a1', null, fakeClient(q3), now);
    expect(q3.calls).toContainEqual([
      'update',
      { estado: 'descartada', atendida_at: '2026-12-14T17:00:00.000Z', atendida_por: null },
    ]);
  });

  it('errores se traducen a español sin filtrar detalles', async () => {
    const query = new FakeQuery({
      data: null,
      error: { message: 'permission denied for table salud_animal_alertas_internas', code: '42501' },
    });
    await expect(listInternalAlerts({ client: fakeClient(query) })).rejects.toThrow(
      /no tiene permiso/
    );
    expect(
      mapInternalAlertsError({ message: 'relation "salud_animal_alertas_internas" does not exist' })
        .message
    ).toMatch(/migración 0006/);
  });
});

describe('polling de respaldo y Realtime', () => {
  it('createPollingRefresher llama en cada intervalo y se detiene', () => {
    vi.useFakeTimers();
    const callback = vi.fn();
    const stop = createPollingRefresher(callback, 5000);
    vi.advanceTimersByTime(15000);
    expect(callback).toHaveBeenCalledTimes(3);
    stop();
    vi.advanceTimersByTime(15000);
    expect(callback).toHaveBeenCalledTimes(3);
  });

  it('sin Realtime conectado, el polling avisa; al conectar se detiene', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    let statusCallback: ((status: string) => void) | undefined;
    let changeCallback: ((payload: unknown) => void) | undefined;
    const channel = {
      on: vi.fn((_type: string, _filter: unknown, cb: (payload: unknown) => void) => {
        changeCallback = cb;
        return channel;
      }),
      subscribe: vi.fn((cb: (status: string) => void) => {
        statusCallback = cb;
        return channel;
      }),
    };
    const client = {
      from: vi.fn(),
      channel: vi.fn(() => channel),
      removeChannel: vi.fn(),
    } as unknown as InternalAlertsClient;

    const unsubscribe = subscribeToInternalAlerts(onChange, { client, pollingMs: 10000 });

    // Aún sin SUBSCRIBED: el respaldo hace polling.
    vi.advanceTimersByTime(10000);
    expect(onChange).toHaveBeenCalledWith({ source: 'polling' });

    // Realtime conecta: se detiene el polling y llegan eventos en vivo.
    statusCallback?.('SUBSCRIBED');
    onChange.mockClear();
    vi.advanceTimersByTime(30000);
    expect(onChange).not.toHaveBeenCalled();
    changeCallback?.({ new: { id: 'a9' } });
    expect(onChange).toHaveBeenCalledWith({
      source: 'realtime',
      payload: { new: { id: 'a9' } },
    });

    // Realtime se cae: vuelve el polling.
    statusCallback?.('CHANNEL_ERROR');
    onChange.mockClear();
    vi.advanceTimersByTime(10000);
    expect(onChange).toHaveBeenCalledWith({ source: 'polling' });

    // Cancelar limpia canal y polling.
    unsubscribe();
    expect(client.removeChannel).toHaveBeenCalledWith(channel);
    onChange.mockClear();
    vi.advanceTimersByTime(30000);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('si channel() truena, queda solo el polling y no lanza', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const client = {
      from: vi.fn(),
      channel: vi.fn(() => {
        throw new Error('realtime no disponible');
      }),
      removeChannel: vi.fn(),
    } as unknown as InternalAlertsClient;
    const unsubscribe = subscribeToInternalAlerts(onChange, { client, pollingMs: 5000 });
    vi.advanceTimersByTime(5000);
    expect(onChange).toHaveBeenCalledWith({ source: 'polling' });
    expect(() => unsubscribe()).not.toThrow();
  });
});
