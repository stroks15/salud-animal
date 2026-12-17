-- ============================================================================
-- 7. Permisos de ejecución: solo authenticated (nunca anon/PUBLIC).
--    Sin esto, la anon key podría llamar las RPC SECURITY DEFINER por
--    PostgREST saltándose la RLS. También se otorga a service_role, como
--    hizo el bucle de funciones de la 0006 con las RPC ya existentes
--    (CREATE OR REPLACE conserva la ACL previa; las nuevas nacían sin él).
--    Los helpers de rol se revocan igual: las políticas que los usan son
--    TO authenticated, anon no los necesita.
-- ============================================================================

revoke execute on function public.salud_animal_pos_exigir_rol_pos() from public, anon;
grant execute on function public.salud_animal_pos_exigir_rol_pos() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_crear_cuenta(varchar, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.salud_animal_pos_crear_cuenta(varchar, uuid, uuid, uuid, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_agregar_cargo(varchar, varchar, varchar, text, numeric, numeric, text, text) from public, anon;
grant execute on function public.salud_animal_pos_agregar_cargo(varchar, varchar, varchar, text, numeric, numeric, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_reversar_cargo(varchar, varchar, varchar, text, text) from public, anon;
grant execute on function public.salud_animal_pos_reversar_cargo(varchar, varchar, varchar, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_abrir_turno(varchar, text, text, numeric) from public, anon;
grant execute on function public.salud_animal_pos_abrir_turno(varchar, text, text, numeric) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_cerrar_turno_ciego(varchar, varchar, numeric, text) from public, anon;
grant execute on function public.salud_animal_pos_cerrar_turno_ciego(varchar, varchar, numeric, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_registrar_pago(varchar, varchar, varchar, text, numeric, text, text, text) from public, anon;
grant execute on function public.salud_animal_pos_registrar_pago(varchar, varchar, varchar, text, numeric, text, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_aplicar_descuento(varchar, varchar, text, numeric, text, text) from public, anon;
grant execute on function public.salud_animal_pos_aplicar_descuento(varchar, varchar, text, numeric, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_cancelar_cuenta(varchar, text, text) from public, anon;
grant execute on function public.salud_animal_pos_cancelar_cuenta(varchar, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_borrar_y_cerrar(varchar, varchar, text, text, jsonb) from public, anon;
grant execute on function public.salud_animal_pos_borrar_y_cerrar(varchar, varchar, text, text, jsonb) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_solicitar_cambio_turno(varchar, varchar, text) from public, anon;
grant execute on function public.salud_animal_pos_solicitar_cambio_turno(varchar, varchar, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_resolver_cambio_turno(varchar, boolean, text, text) from public, anon;
grant execute on function public.salud_animal_pos_resolver_cambio_turno(varchar, boolean, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_retirar_dinero(varchar, varchar, numeric, text, text, text) from public, anon;
grant execute on function public.salud_animal_pos_retirar_dinero(varchar, varchar, numeric, text, text, text) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_veterinario_de_consulta(uuid) from public, anon;
grant execute on function public.salud_animal_pos_veterinario_de_consulta(uuid) to authenticated, service_role;

-- Helpers de rol (las políticas del §8 evalúan es_admin como el usuario
-- que consulta: authenticated necesita EXECUTE; anon/PUBLIC no).
revoke execute on function public.salud_animal_pos_rol_actual() from public, anon;
grant execute on function public.salud_animal_pos_rol_actual() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_es_master() from public, anon;
grant execute on function public.salud_animal_pos_es_master() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_es_admin() from public, anon;
grant execute on function public.salud_animal_pos_es_admin() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_es_rol(text[]) from public, anon;
grant execute on function public.salud_animal_pos_es_rol(text[]) to authenticated, service_role;

-- Resto de funciones pos_* de la 0005 (folio, hora y triggers): la 0006
-- ya les revocó anon/PUBLIC con su bucle, pero se repite aquí para que
-- la 0008 no dependa de ese bucle. Los triggers no se invocan directo;
-- authenticated conserva EXECUTE por el default de folio al insertar.
revoke execute on function public.salud_animal_pos_generar_folio_cuenta() from public, anon;
grant execute on function public.salud_animal_pos_generar_folio_cuenta() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_hora_clinica(timestamptz) from public, anon;
grant execute on function public.salud_animal_pos_hora_clinica(timestamptz) to authenticated, service_role;

revoke execute on function public.salud_animal_pos_trg_bloquear_modificacion() from public, anon;
grant execute on function public.salud_animal_pos_trg_bloquear_modificacion() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_trg_auditoria_hash() from public, anon;
grant execute on function public.salud_animal_pos_trg_auditoria_hash() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_trg_recalcular_cuenta() from public, anon;
grant execute on function public.salud_animal_pos_trg_recalcular_cuenta() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_trg_pago_no_excede_saldo() from public, anon;
grant execute on function public.salud_animal_pos_trg_pago_no_excede_saldo() to authenticated, service_role;

revoke execute on function public.salud_animal_pos_trg_anti_solapamiento_cita() from public, anon;
grant execute on function public.salud_animal_pos_trg_anti_solapamiento_cita() to authenticated, service_role;

-- ============================================================================
-- 8. Cerrar la escritura directa: la única vía es la RPC.
--    OJO con la 0006 ya aplicada: su §11 borró las políticas pos_* de la
--    0005 y creó sa_personal_insert / sa_personal_update /
--    sa_admin_delete en TODAS las tablas salud_animal_*, así que borrar
--    solo pos_cuentas_insertar etc. no cerraba nada. Aquí se retiran las
--    sa_* de escritura en las tablas que se escriben por RPC (las RPC
--    SECURITY DEFINER escriben como dueño y no necesitan políticas; la
--    lectura sa_personal_select se queda). Conceptos/medicamentos/
--    perfiles se siguen escribiendo directo desde la página, pero solo
--    admin/maestro (diseño 0005). Auditoría, registros de borrado y
--    respaldos vuelven a lectura solo-admin (la 0006 los dejó legibles
--    y escribibles por todo el personal).
-- ============================================================================

-- Tablas de negocio POS: sin INSERT/UPDATE/DELETE directo.
drop policy if exists sa_personal_insert on public.salud_animal_pos_cuentas;
drop policy if exists sa_personal_update on public.salud_animal_pos_cuentas;
drop policy if exists sa_admin_delete on public.salud_animal_pos_cuentas;
drop policy if exists pos_cuentas_insertar on public.salud_animal_pos_cuentas;

drop policy if exists sa_personal_insert on public.salud_animal_pos_cargos_cuenta;
drop policy if exists sa_personal_update on public.salud_animal_pos_cargos_cuenta;
drop policy if exists sa_admin_delete on public.salud_animal_pos_cargos_cuenta;

drop policy if exists sa_personal_insert on public.salud_animal_pos_pagos_cuenta;
drop policy if exists sa_personal_update on public.salud_animal_pos_pagos_cuenta;
drop policy if exists sa_admin_delete on public.salud_animal_pos_pagos_cuenta;

drop policy if exists sa_personal_insert on public.salud_animal_pos_descuentos_cuenta;
drop policy if exists sa_personal_update on public.salud_animal_pos_descuentos_cuenta;
drop policy if exists sa_admin_delete on public.salud_animal_pos_descuentos_cuenta;

drop policy if exists sa_personal_insert on public.salud_animal_pos_movimientos_cuenta;
drop policy if exists sa_personal_update on public.salud_animal_pos_movimientos_cuenta;
drop policy if exists sa_admin_delete on public.salud_animal_pos_movimientos_cuenta;

drop policy if exists sa_personal_insert on public.salud_animal_pos_turnos_caja;
drop policy if exists sa_personal_update on public.salud_animal_pos_turnos_caja;
drop policy if exists sa_admin_delete on public.salud_animal_pos_turnos_caja;
drop policy if exists pos_turnos_insertar on public.salud_animal_pos_turnos_caja;

drop policy if exists sa_personal_insert on public.salud_animal_pos_cortes_caja;
drop policy if exists sa_personal_update on public.salud_animal_pos_cortes_caja;
drop policy if exists sa_admin_delete on public.salud_animal_pos_cortes_caja;

drop policy if exists sa_personal_insert on public.salud_animal_pos_retiros_caja;
drop policy if exists sa_personal_update on public.salud_animal_pos_retiros_caja;
drop policy if exists sa_admin_delete on public.salud_animal_pos_retiros_caja;

drop policy if exists sa_personal_insert on public.salud_animal_pos_cambios_turno;
drop policy if exists sa_personal_update on public.salud_animal_pos_cambios_turno;
drop policy if exists sa_admin_delete on public.salud_animal_pos_cambios_turno;
drop policy if exists pos_cambios_insertar on public.salud_animal_pos_cambios_turno;

-- Catálogos que la página sí escribe directo: solo admin/maestro.
drop policy if exists sa_personal_insert on public.salud_animal_pos_conceptos;
drop policy if exists sa_personal_update on public.salud_animal_pos_conceptos;
drop policy if exists sa_admin_delete on public.salud_animal_pos_conceptos;
drop policy if exists pos_conceptos_escribir on public.salud_animal_pos_conceptos;
create policy pos_conceptos_escribir on public.salud_animal_pos_conceptos
  for all to authenticated
  using (public.salud_animal_pos_es_admin())
  with check (public.salud_animal_pos_es_admin());

drop policy if exists sa_personal_insert on public.salud_animal_pos_medicamentos;
drop policy if exists sa_personal_update on public.salud_animal_pos_medicamentos;
drop policy if exists sa_admin_delete on public.salud_animal_pos_medicamentos;
drop policy if exists pos_medicamentos_escribir on public.salud_animal_pos_medicamentos;
create policy pos_medicamentos_escribir on public.salud_animal_pos_medicamentos
  for all to authenticated
  using (public.salud_animal_pos_es_admin())
  with check (public.salud_animal_pos_es_admin());

drop policy if exists sa_personal_insert on public.salud_animal_pos_perfiles_trabajador;
drop policy if exists sa_personal_update on public.salud_animal_pos_perfiles_trabajador;
drop policy if exists sa_admin_delete on public.salud_animal_pos_perfiles_trabajador;
drop policy if exists pos_perfiles_escribir on public.salud_animal_pos_perfiles_trabajador;
create policy pos_perfiles_escribir on public.salud_animal_pos_perfiles_trabajador
  for all to authenticated
  using (public.salud_animal_pos_es_admin())
  with check (public.salud_animal_pos_es_admin());

-- Auditoría / borrado / respaldos: lectura solo admin/maestro, sin
-- escritura directa (borrado se escribe por RPC; auditoría y respaldos
-- por triggers/service_role).
drop policy if exists sa_personal_select on public.salud_animal_pos_auditoria_eventos;
drop policy if exists sa_personal_insert on public.salud_animal_pos_auditoria_eventos;
drop policy if exists sa_personal_update on public.salud_animal_pos_auditoria_eventos;
drop policy if exists sa_admin_delete on public.salud_animal_pos_auditoria_eventos;
drop policy if exists pos_auditoria_ver on public.salud_animal_pos_auditoria_eventos;
create policy pos_auditoria_ver on public.salud_animal_pos_auditoria_eventos
  for select to authenticated using (public.salud_animal_pos_es_admin());

drop policy if exists sa_personal_select on public.salud_animal_pos_registros_borrado;
drop policy if exists sa_personal_insert on public.salud_animal_pos_registros_borrado;
drop policy if exists sa_personal_update on public.salud_animal_pos_registros_borrado;
drop policy if exists sa_admin_delete on public.salud_animal_pos_registros_borrado;
drop policy if exists pos_borrado_ver on public.salud_animal_pos_registros_borrado;
create policy pos_borrado_ver on public.salud_animal_pos_registros_borrado
  for select to authenticated using (public.salud_animal_pos_es_admin());

drop policy if exists sa_personal_select on public.salud_animal_pos_respaldos;
drop policy if exists sa_personal_insert on public.salud_animal_pos_respaldos;
drop policy if exists sa_personal_update on public.salud_animal_pos_respaldos;
drop policy if exists sa_admin_delete on public.salud_animal_pos_respaldos;
drop policy if exists pos_respaldos_ver on public.salud_animal_pos_respaldos;
create policy pos_respaldos_ver on public.salud_animal_pos_respaldos
  for select to authenticated using (public.salud_animal_pos_es_admin());

commit;

-- ============================================================================
-- 9. Verificación (correr después de aplicar, con sesión de clínica)
-- ============================================================================
-- -- Las 13 RPC de negocio existen y anon NO tiene EXECUTE:
-- SELECT p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_puede,
--        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_puede
-- FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
-- WHERE n.nspname = 'public' AND p.proname LIKE 'salud_animal_pos_%'
-- ORDER BY p.proname;
-- -- cargo_id existe en movimientos:
-- SELECT column_name FROM information_schema.columns
-- WHERE table_name = 'salud_animal_pos_movimientos_cuenta' AND column_name = 'cargo_id';
-- -- Sin políticas de escritura directa en tablas de negocio POS (solo
-- -- SELECT sa_personal_select; conceptos/medicamentos/perfiles con
-- -- pos_*_escribir admin; auditoría/borrado/respaldos pos_*_ver admin):
-- SELECT tablename, policyname, cmd FROM pg_policies
-- WHERE tablename LIKE 'salud_animal_pos_%' ORDER BY tablename, policyname;
-- -- Con sesión de cada rol (maestro/admin/recepcion/veterinario):
-- SELECT public.salud_animal_pos_rol_actual(),
--        public.salud_animal_pos_exigir_rol_pos();
