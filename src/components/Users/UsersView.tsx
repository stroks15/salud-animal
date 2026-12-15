import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ETIQUETAS_ROL,
  UsuarioGestionable,
  RolGestionable,
  actualizarUsuarioMaestro,
  cambiarActivoUsuarioMaestro,
  crearUsuarioMaestro,
  eliminarUsuarioMaestro,
  listarUsuariosMaestro,
} from '../../domain/services/masterUsersService';

interface UsersViewProps {
  currentUsername?: string;
  currentUserId?: string;
  isMaster?: boolean;
}

const ROLES = Object.keys(ETIQUETAS_ROL) as RolGestionable[];
const inputClass = 'w-full border border-slate-300 rounded-xl px-3 py-2.5 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600';
const labelClass = 'block text-xs font-semibold text-slate-700 mb-1.5';
const primaryClass = 'px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60';
const secondaryClass = 'px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60';

export const UsersView: React.FC<UsersViewProps> = ({ currentUserId, isMaster }) => {
  const [users, setUsers] = useState<UsuarioGestionable[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<UsuarioGestionable | null>(null);
  const [nombre, setNombre] = useState('');
  const [usuarioOCorreo, setUsuarioOCorreo] = useState('');
  const [rol, setRol] = useState<RolGestionable>('recepcion');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!isMaster) { setLoading(false); return; }
    setLoading(true);
    try { setUsers(await listarUsuariosMaestro()); }
    catch (err: any) { setError(err?.message || 'No se pudieron cargar los usuarios en línea.'); }
    finally { setLoading(false); }
  }, [isMaster]);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? users.filter((u) => [u.nombre, u.usuario, u.correo, u.rol || ''].join(' ').toLowerCase().includes(q)) : users;
  }, [users, search]);

  if (!isMaster) {
    return <div className="flex-1 overflow-y-auto pb-6">
      <h1 className="text-2xl font-bold text-slate-900">Usuarios</h1>
      <div className="mt-4 bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-xl text-sm">
        Solo la cuenta maestra Dexterh4ck puede crear o cambiar usuarios, correos, contraseñas y roles.
      </div>
    </div>;
  }

  const reset = () => {
    setEditing(null); setNombre(''); setUsuarioOCorreo(''); setRol('recepcion');
    setPassword(''); setConfirmPassword(''); setShowForm(false);
  };
  const openCreate = () => { reset(); setShowForm(true); };
  const openEdit = (u: UsuarioGestionable) => {
    setEditing(u); setNombre(u.nombre); setUsuarioOCorreo(u.correo);
    setRol(u.rol || 'recepcion'); setPassword(''); setConfirmPassword(''); setShowForm(true);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setNotice('');
    if (password && password !== confirmPassword) { setError('La contraseña y su confirmación no coinciden.'); return; }
    if (!editing && !password) { setError('Escribe la contraseña del nuevo usuario.'); return; }
    setSaving(true);
    try {
      if (editing) {
        await actualizarUsuarioMaestro(editing.id, { nombre, usuarioOCorreo, rol, password: password || undefined });
        setNotice(`Usuario ${nombre} actualizado en línea.`);
      } else {
        await crearUsuarioMaestro({ nombre, usuarioOCorreo, rol, password });
        setNotice(`Usuario ${nombre} creado en línea. Ya puede entrar con su usuario o correo.`);
      }
      reset(); await load();
    } catch (err: any) { setError(err?.message || 'No se pudo guardar el usuario.'); }
    finally { setSaving(false); }
  };

  const toggle = async (u: UsuarioGestionable) => {
    const accion = u.activo ? 'desactivar' : 'activar';
    if (!window.confirm(`¿${accion === 'desactivar' ? 'Desactivar' : 'Activar'} a ${u.nombre}?`)) return;
    setError(''); setNotice('');
    try {
      await cambiarActivoUsuarioMaestro(u.id, !u.activo);
      setNotice(`Usuario ${u.nombre} ${u.activo ? 'desactivado' : 'activado'}.`);
      await load();
    } catch (err: any) { setError(err?.message || 'No se pudo cambiar el estado.'); }
  };

  const remove = async (u: UsuarioGestionable) => {
    if (!window.confirm(`¿Eliminar definitivamente a ${u.nombre} (${u.correo})? Para conservar historial, mejor desactívalo.`)) return;
    setError(''); setNotice('');
    try {
      await eliminarUsuarioMaestro(u.id);
      setNotice(`Usuario ${u.nombre} eliminado.`);
      await load();
    } catch (err: any) { setError(err?.message || 'No se pudo eliminar el usuario.'); }
  };

  return <div className="flex-1 overflow-y-auto flex flex-col gap-4 pb-6">
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Usuarios</h1>
        <p className="text-sm text-slate-500">Gestión real en línea de la cuenta maestra. Los cambios se guardan en Supabase Auth y quedan auditados; no se guardan contraseñas en este dispositivo.</p>
      </div>
      <button className={primaryClass} onClick={openCreate}>Nuevo usuario</button>
    </div>

    {error && <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm">{error}</div>}
    {notice && <div className="bg-green-50 border border-green-200 text-green-800 px-4 py-3 rounded-xl text-sm">{notice}</div>}

    <input className={inputClass} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nombre, usuario, correo o rol..." />

    {showForm && <form onSubmit={save} className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col gap-4">
      <h2 className="text-lg font-bold">{editing ? 'Editar usuario' : 'Nuevo usuario'}</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div><label className={labelClass}>Nombre completo</label><input className={inputClass} value={nombre} onChange={(e) => setNombre(e.target.value)} required /></div>
        <div><label className={labelClass}>Usuario corto o correo</label><input className={inputClass} value={usuarioOCorreo} onChange={(e) => setUsuarioOCorreo(e.target.value)} required placeholder="Ej. Ana o ana@ejemplo.mx" /><p className="text-[11px] text-slate-500 mt-1">El correo completo se respeta. Dexterh4ck usa su correo real registrado; los demás usuarios cortos se convierten a usuario@salud-animal.mx.</p></div>
        <div><label className={labelClass}>Rol</label><select className={inputClass} value={rol} onChange={(e) => setRol(e.target.value as RolGestionable)}>{ROLES.map((r) => <option key={r} value={r}>{ETIQUETAS_ROL[r]}</option>)}</select></div>
        <div><label className={labelClass}>{editing ? 'Contraseña nueva (opcional)' : 'Contraseña'}</label><input className={inputClass} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required={!editing} placeholder={editing ? 'Déjala vacía para no cambiarla' : 'Mínimo 8 caracteres, letras y número'} /></div>
        <div><label className={labelClass}>Confirmar contraseña</label><input className={inputClass} type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required={!editing || Boolean(password)} /></div>
      </div>
      <div className="flex gap-2"><button className={primaryClass} disabled={saving}>{saving ? 'Guardando...' : 'Guardar en línea'}</button><button type="button" className={secondaryClass} onClick={reset}>Cancelar</button></div>
    </form>}

    {loading ? <p className="text-sm text-slate-500">Cargando usuarios en línea...</p> : (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {filtered.map((u) => <article key={u.id} className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col gap-2">
          <div className="flex items-start justify-between gap-2">
            <div><h3 className="font-bold text-slate-900">{u.nombre}</h3><p className="text-xs text-slate-500">{u.usuario} · {u.correo}</p></div>
            <span className={`text-[11px] font-bold px-2 py-1 rounded-full ${u.activo ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700'}`}>{u.activo ? 'Activo' : 'Desactivado'}</span>
          </div>
          <p className="text-xs text-slate-600">Rol: <strong>{u.rol ? ETIQUETAS_ROL[u.rol] : 'Sin rol válido'}</strong> · {u.confirmado ? 'Confirmado' : 'Sin confirmar'}</p>
          {u.ultimoAccesoEn && <p className="text-[11px] text-slate-400">Último acceso: {new Date(u.ultimoAccesoEn).toLocaleString('es-MX')}</p>}
          <div className="flex flex-wrap gap-2 mt-1">
            <button className={secondaryClass} onClick={() => openEdit(u)}>Editar / contraseña</button>
            <button className={secondaryClass} disabled={u.id === currentUserId} onClick={() => void toggle(u)}>{u.activo ? 'Desactivar' : 'Activar'}</button>
            <button className={`${secondaryClass} text-red-700`} disabled={u.id === currentUserId} onClick={() => void remove(u)}>Eliminar</button>
          </div>
        </article>)}
        {filtered.length === 0 && <p className="text-sm text-slate-500">No hay usuarios que coincidan.</p>}
      </div>
    )}
  </div>;
};
