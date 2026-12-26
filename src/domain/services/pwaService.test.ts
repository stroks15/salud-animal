import { describe, expect, it } from 'vitest';
import {
  accionInstalacion,
  detectarPlataforma,
  esIosConPantallaTactil,
  estaInstalada,
  pasosInstalacion,
} from './pwaService';

const UA_ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
const UA_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const UA_ESCRITORIO =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';

describe('pwaService', () => {
  it('detecta la plataforma del equipo', () => {
    expect(detectarPlataforma(UA_ANDROID)).toBe('android');
    expect(detectarPlataforma(UA_IOS)).toBe('ios');
    expect(detectarPlataforma(UA_ESCRITORIO)).toBe('escritorio');
    expect(detectarPlataforma('')).toBe('desconocida');
  });

  it('iPad que se anuncia como Mac se trata como iOS si es táctil', () => {
    const uaIpad =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';
    expect(esIosConPantallaTactil(uaIpad, 5)).toBe(true);
    expect(esIosConPantallaTactil(uaIpad, 0)).toBe(false);
  });

  it('con aviso nativo usa el aviso; instalada no ofrece instalar', () => {
    expect(
      accionInstalacion({ userAgent: UA_ANDROID, instalada: false, avisoNativoDisponible: true }),
    ).toEqual({ tipo: 'aviso-nativo' });
    expect(
      accionInstalacion({ userAgent: UA_ANDROID, instalada: true, avisoNativoDisponible: true }),
    ).toEqual({ tipo: 'ya-instalada' });
  });

  it('en iOS da los pasos de Safari y en Android el menú del navegador', () => {
    const ios = accionInstalacion({
      userAgent: UA_IOS,
      instalada: false,
      avisoNativoDisponible: false,
    });
    expect(ios.tipo).toBe('instrucciones');
    if (ios.tipo === 'instrucciones') {
      expect(ios.pasos.join(' ')).toContain('Añadir a pantalla de inicio');
    }
    expect(pasosInstalacion('android').join(' ')).toContain('Instalar aplicación');
    expect(pasosInstalacion('escritorio').join(' ')).toContain('Chrome o Edge');
  });

  it('estaInstalada cubre standalone estándar e iOS', () => {
    expect(estaInstalada(() => ({ matches: true }), undefined)).toBe(true);
    expect(estaInstalada(() => ({ matches: false }), true)).toBe(true);
    expect(estaInstalada(() => ({ matches: false }), false)).toBe(false);
    expect(estaInstalada(undefined, undefined)).toBe(false);
  });
});
