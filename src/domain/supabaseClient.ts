/// <reference types="vite/client" />
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Supabase es OPCIONAL en Salud Animal: sin estas variables la app funciona
// en modo demo con los datos de ejemplo (ver README.md y .env.example).
// Antes el código traía hardcodeada la URL y la clave de otro proyecto;
// eso se eliminó: aquí no hay credenciales de nadie.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase: SupabaseClient = createClient(
  SUPABASE_URL || 'https://placeholder.supabase.co',
  SUPABASE_ANON_KEY || 'placeholder-anon-key'
);
