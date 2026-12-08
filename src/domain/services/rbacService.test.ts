import { describe, it, expect } from 'vitest';
import { 
  canAccessModule, 
  canAccessSubmodule, 
  getAccessibleModules 
} from './rbacService';

describe('rbacService', () => {
  it('Administrador should have full access to all modules including cobros and finanzas', () => {
    const modules = getAccessibleModules('Administrador');
    expect(modules).toEqual(['pacientes', 'clinica', 'peluqueria', 'inventario', 'cobros', 'finanzas', 'whatsapp', 'proveedores']);

    expect(canAccessModule('Administrador', 'cobros')).toBe(true);
    expect(canAccessModule('Administrador', 'proveedores')).toBe(true);
    expect(canAccessModule('Administrador', 'inventario')).toBe(true);
    expect(canAccessModule('Administrador', 'clinica')).toBe(true);
    expect(canAccessModule('Administrador', 'finanzas')).toBe(true);
  });

  it('Veterinario should access clinica, pacientes, AND cobros, but NOT peluqueria, proveedores, inventario or finanzas', () => {
    const modules = getAccessibleModules('Veterinario');
    expect(modules).toEqual(['pacientes', 'clinica', 'cobros', 'whatsapp']);

    expect(canAccessModule('Veterinario', 'clinica')).toBe(true);
    expect(canAccessModule('Veterinario', 'pacientes')).toBe(true);
    expect(canAccessModule('Veterinario', 'cobros')).toBe(true);
    expect(canAccessModule('Veterinario', 'peluqueria')).toBe(false);
    expect(canAccessModule('Veterinario', 'proveedores')).toBe(false);
    expect(canAccessModule('Veterinario', 'inventario')).toBe(false);
    expect(canAccessModule('Veterinario', 'finanzas')).toBe(false);
  });

  it('Recepcion (Luis) should access pacientes, peluqueria, inventario, cobros, finanzas, whatsapp y proveedores, but NOT clinica', () => {
    const modules = getAccessibleModules('Recepcion');
    expect(modules).toEqual(['pacientes', 'peluqueria', 'inventario', 'cobros', 'finanzas', 'whatsapp', 'proveedores']);

    expect(canAccessModule('Recepcion', 'peluqueria')).toBe(true);
    expect(canAccessModule('Recepcion', 'cobros')).toBe(true);
    expect(canAccessModule('Recepcion', 'finanzas')).toBe(true);
    expect(canAccessModule('Recepcion', 'pacientes')).toBe(true);
    expect(canAccessModule('Recepcion', 'inventario')).toBe(true);
    expect(canAccessModule('Recepcion', 'proveedores')).toBe(true);
    expect(canAccessModule('Recepcion', 'clinica')).toBe(false);
  });
});
