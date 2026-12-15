import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  extractPrivateFilePath,
  resolvePrivateFileUrl,
  uploadPrivateFile
} from './privateStorageService';
import { supabase } from '../supabaseClient';

describe('privateStorageService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('extracts paths from stored paths and previous public/signed URLs', () => {
    expect(extractPrivateFilePath('consultas/estudio.pdf')).toBe('consultas/estudio.pdf');
    expect(
      extractPrivateFilePath(
        'https://proyecto.supabase.co/storage/v1/object/public/veterinaria-archivos/comprobantes/pago%20uno.pdf'
      )
    ).toBe('comprobantes/pago uno.pdf');
    expect(
      extractPrivateFilePath(
        'https://proyecto.supabase.co/storage/v1/object/sign/veterinaria-archivos/recetas/receta.pdf?token=abc'
      )
    ).toBe('recetas/receta.pdf');
    expect(extractPrivateFilePath('https://ejemplo.com/archivo.pdf')).toBeNull();
    expect(extractPrivateFilePath('data:application/pdf;base64,abc')).toBeNull();
  });

  it('resolves previous public URL to a fresh signed URL', async () => {
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://proyecto.supabase.co/firmada' },
      error: null
    });
    vi.spyOn(supabase.storage, 'from').mockReturnValue({ createSignedUrl } as any);

    const url = await resolvePrivateFileUrl(
      'https://proyecto.supabase.co/storage/v1/object/public/veterinaria-archivos/facturas/factura.pdf'
    );

    expect(url).toBe('https://proyecto.supabase.co/firmada');
    expect(createSignedUrl).toHaveBeenCalledWith('facturas/factura.pdf', 3600);
  });

  it('keeps data and external URLs unchanged', async () => {
    await expect(resolvePrivateFileUrl('data:text/plain;base64,abc')).resolves.toBe(
      'data:text/plain;base64,abc'
    );
    await expect(resolvePrivateFileUrl('https://ejemplo.com/archivo.pdf')).resolves.toBe(
      'https://ejemplo.com/archivo.pdf'
    );
  });

  it('uploads to private bucket and returns path plus signed URL', async () => {
    const upload = vi.fn().mockResolvedValue({
      data: { path: 'consultas/123_abc.pdf' },
      error: null
    });
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://proyecto.supabase.co/firmada' },
      error: null
    });
    vi.spyOn(supabase.storage, 'from').mockReturnValue({ upload, createSignedUrl } as any);

    const file = new File(['contenido'], 'estudio.pdf', { type: 'application/pdf' });
    const result = await uploadPrivateFile('consultas', file, file.name);

    expect(result).toEqual({
      name: 'estudio.pdf',
      path: 'consultas/123_abc.pdf',
      signedUrl: 'https://proyecto.supabase.co/firmada'
    });
    expect(upload).toHaveBeenCalledWith(
      expect.stringMatching(/^consultas\/.+\.pdf$/),
      file,
      { cacheControl: '3600', upsert: false }
    );
  });
});
