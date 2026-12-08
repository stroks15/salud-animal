import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LocalUser,
  LocalUserRole,
  createLocalUser,
  deleteLocalUser,
  listLocalUsers,
  resetLocalUserPassword,
  setLocalUserActive,
  updateLocalUser
} from '../../domain/services/userManagementService';
import { UserRoleType } from '../../domain/services/rbacService';

interface UsersViewProps {
  /** Usuario (email) de la sesión actual: su propia cuenta no se puede desactivar ni eliminar. */
  currentUsername?: string;
  /** Rol de la sesión actual: solo el Administrador ve esta sección. */
  currentRole?: UserRoleType;
}

const ROLES: LocalUserRole[] = ['Administrador', 'Veterinario', 'Recepcion'];

const inputClass =
  'w-full border border-slate-300 rounded-xl px-3 py-2.5 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent';
const labelClass = 'block text-xs font-semibold text-slate-700 mb-1.5';
const primaryButtonClass =
  'flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed';
const secondaryButtonClass =
  'flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 transition-colors cursor-pointer';

export const UsersView: React.FC<UsersViewProps> = ({ currentUsername, currentRole }) => {
  const [users, setUsers] = useState<LocalUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Formulario crear / editar
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formRole, setFormRole] = useState<LocalUserRole>('Recepcion');
  const [formPassword, setFormPassword] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // Cambio de contraseña (el administrador fija una contraseña nueva)
  const [passwordUserId, setPasswordUserId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSavingPassword, setIsSavingPassword] = useState(false);

  const loadUsers = useCallback(async () => {
    setIsLoading(true);
    try {
      setUsers(await listLocalUsers());
    } catch (err: any) {
      setError('No se pudieron cargar los usuarios: ' + (err?.message || 'Error desconocido.'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const isSelf = useCallback(
    (user: LocalUser) => {
      if (!currentUsername) return false;
      const clean = currentUsername.trim().toLowerCase();
      return user.email.toLowerCase() === clean || user.username.toLowerCase() === clean;
    },
    [currentUsername]
  );

  const filteredUsers = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return users;
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(query) ||
        u.username.toLowerCase().includes(query) ||
        u.email.toLowerCase().includes(query) ||
        u.roleLabel.toLowerCase().includes(query)
    );
  }, [users, search]);

  const passwordTarget = passwordUserId ? users.find((u) => u.id === passwordUserId) : undefined;

  // Solo el Administrador puede gestionar usuarios.
  if (currentRole && currentRole !== 'Administrador') {
    return (
      <div className="flex-1 overflow-y-auto flex flex-col gap-4 pb-6">
        <h1 className="text-2xl font-bold text-slate-900">Usuarios</h1>
        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-xl text-sm font-medium flex items-center gap-2">
          <span className="material-symbols-outlined text-[20px]">lock</span>
          <span>Solo el Administrador puede gestionar los usuarios del sistema.</span>
        </div>
      </div>
    );
  }

  const resetForm = () => {
    setEditingId(null);
    setFormName('');
    setFormUsername('');
    setFormEmail('');
    setFormRole('Recepcion');
    setFormPassword('');
    setShowForm(false);
  };

  const openCreateForm = () => {
    resetForm();
    setShowForm(true);
  };

  const openEditForm = (user: LocalUser) => {
    setEditingId(user.id);
    setFormName(user.name);
    setFormUsername(user.username);
    setFormEmail(user.email);
    setFormRole(user.role);
    setFormPassword('');
    setShowForm(true);
    setPasswordUserId(null);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setIsSaving(true);
    try {
      if (editingId) {
        await updateLocalUser(editingId, {
          name: formName,
          username: formUsername,
          email: formEmail,
          role: formRole
        });
        setNotice('Usuario actualizado correctamente.');
      } else {
        await createLocalUser({
          name: formName,
          username: formUsername,
          email: formEmail,
          role: formRole,
          password: formPassword
        });
        setNotice('Usuario creado correctamente.');
      }
      resetForm();
      await loadUsers();
    } catch (err: any) {
      setError(err?.message || 'No se pudo guardar el usuario.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (user: LocalUser) => {
    setError('');
    setNotice('');
    try {
      await setLocalUserActive(user.id, !user.isActive);
      setNotice(
        user.isActive
          ? `Usuario "${user.name}" desactivado: ya no podrá iniciar sesión.`
          : `Usuario "${user.name}" activado.`
      );
      await loadUsers();
    } catch (err: any) {
      setError(err?.message || 'No se pudo cambiar el estado del usuario.');
    }
  };

  const handleDelete = async (user: LocalUser) => {
    if (isSelf(user)) return;
    if (!window.confirm(`¿Eliminar al usuario "${user.name}" (${user.email})? Esta acción no se puede deshacer.`)) {
      return;
    }
    setError('');
    setNotice('');
    try {
      deleteLocalUser(user.id);
      setNotice(`Usuario "${user.name}" eliminado.`);
      await loadUsers();
    } catch (err: any) {
      setError(err?.message || 'No se pudo eliminar el usuario.');
    }
  };

  const handleResetPassword = async (user: LocalUser) => {
    if (
      !window.confirm(
        `¿Restablecer la contraseña de "${user.name}"? Se generará una contraseña temporal que deberás comunicarle.`
      )
    ) {
      return;
    }
    setError('');
    setNotice('');
    try {
      const temp = await resetLocalUserPassword(user.id);
      setNotice(
        `Contraseña temporal de "${user.name}": ${temp}. Compártela con el usuario y pídele que la cambie al entrar.`
      );
      await loadUsers();
    } catch (err: any) {
      setError(err?.message || 'No se pudo restablecer la contraseña.');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTarget) return;
    setError('');
    setNotice('');
    if (newPassword !== confirmPassword) {
      setError('La contraseña nueva y su confirmación no coinciden.');
      return;
    }
    setIsSavingPassword(true);
    try {
      // El administrador fija directamente la contraseña nueva.
      await resetLocalUserPassword(passwordTarget.id, newPassword);
      setNotice(`Contraseña de "${passwordTarget.name}" actualizada correctamente.`);
      setPasswordUserId(null);
      setNewPassword('');
      setConfirmPassword('');
      await loadUsers();
    } catch (err: any) {
      setError(err?.message || 'No se pudo cambiar la contraseña.');
    } finally {
      setIsSavingPassword(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto flex flex-col gap-4 pb-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Usuarios</h1>
          <p className="text-sm text-slate-500">
            Gestiona quién puede entrar a la app, su rol y su contraseña. Los cambios se guardan en este
            dispositivo, sin depender de GitHub ni de Supabase.
          </p>
        </div>
        <button onClick={openCreateForm} className={primaryButtonClass}>
          <span className="material-symbols-outlined text-[18px]">person_add</span>
          <span>Nuevo usuario</span>
        </button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-medium flex items-center gap-2">
          <span className="material-symbols-outlined text-[20px]">error</span>
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="bg-green-50 border border-green-200 text-green-800 px-4 py-3 rounded-xl text-sm font-medium flex items-center gap-2">
          <span className="material-symbols-outlined text-[20px]">check_circle</span>
          <span>{notice}</span>
        </div>
      )}

      {/* Buscador */}
      <div className="relative">
        <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-[20px]">
          search
        </span>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por nombre, usuario, correo o rol..."
          className="w-full border border-slate-300 rounded-xl pl-10 pr-3 py-2.5 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
        />
      </div>

      {/* Formulario crear / editar */}
      {showForm && (
        <form
          onSubmit={handleSaveUser}
          className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-5 flex flex-col gap-4"
        >
          <h2 className="text-lg font-bold text-slate-900">
            {editingId ? 'Editar usuario' : 'Nuevo usuario'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass} htmlFor="user-name">
                Nombre completo
              </label>
              <input
                id="user-name"
                type="text"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                required
                placeholder="Ej. Ana Martínez"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="user-username">
                Nombre de usuario
              </label>
              <input
                id="user-username"
                type="text"
                value={formUsername}
                onChange={(e) => setFormUsername(e.target.value)}
                required
                placeholder="Ej. Ana"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="user-email">
                Correo electrónico
              </label>
              <input
                id="user-email"
                type="email"
                value={formEmail}
                onChange={(e) => setFormEmail(e.target.value)}
                required
                placeholder="Ej. ana@salud-animal.mx"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="user-role">
                Rol
              </label>
              <select
                id="user-role"
                value={formRole}
                onChange={(e) => setFormRole(e.target.value as LocalUserRole)}
                className={inputClass}
              >
                {ROLES.map((role) => (
                  <option key={role} value={role}>
                    {role === 'Administrador'
                      ? 'Administrador'
                      : role === 'Veterinario'
                        ? 'Veterinario'
                        : 'Recepción'}
                  </option>
                ))}
              </select>
            </div>
            {!editingId && (
              <div>
                <label className={labelClass} htmlFor="user-password">
                  Contraseña inicial (mínimo 8 caracteres)
                </label>
                <input
                  id="user-password"
                  type="password"
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="••••••••"
                  className={inputClass}
                />
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={isSaving} className={primaryButtonClass}>
              <span className="material-symbols-outlined text-[18px]">save</span>
              <span>{isSaving ? 'Guardando...' : editingId ? 'Guardar cambios' : 'Crear usuario'}</span>
            </button>
            <button type="button" onClick={resetForm} className={secondaryButtonClass}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      {/* Cambio de contraseña */}
      {passwordTarget && (
        <form
          onSubmit={handleChangePassword}
          className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-5 flex flex-col gap-4"
        >
          <h2 className="text-lg font-bold text-slate-900">
            Cambiar contraseña de {passwordTarget.name}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass} htmlFor="new-password">
                Contraseña nueva (mínimo 8 caracteres)
              </label>
              <input
                id="new-password"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
                placeholder="••••••••"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="confirm-password">
                Confirmar contraseña nueva
              </label>
              <input
                id="confirm-password"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
                placeholder="••••••••"
                className={inputClass}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={isSavingPassword} className={primaryButtonClass}>
              <span className="material-symbols-outlined text-[18px]">key</span>
              <span>{isSavingPassword ? 'Guardando...' : 'Cambiar contraseña'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPasswordUserId(null);
                setNewPassword('');
                setConfirmPassword('');
              }}
              className={secondaryButtonClass}
            >
              Cancelar
            </button>
          </div>
        </form>
      )}

      {/* Tabla de usuarios */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        {isLoading ? (
          <p className="p-5 text-sm text-slate-500">Cargando usuarios...</p>
        ) : filteredUsers.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">
            No se encontraron usuarios. Prueba con otra búsqueda o crea un usuario nuevo.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3 font-semibold">Nombre</th>
                  <th className="px-4 py-3 font-semibold">Usuario / Correo</th>
                  <th className="px-4 py-3 font-semibold">Rol</th>
                  <th className="px-4 py-3 font-semibold">Estado</th>
                  <th className="px-4 py-3 font-semibold text-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((user) => {
                  const self = isSelf(user);
                  return (
                    <tr key={user.id} className="border-t border-slate-100 hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <span className="font-semibold text-slate-900">{user.name}</span>
                        {self && (
                          <span className="ml-2 text-[11px] font-semibold bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full">
                            Tu cuenta
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="block font-medium text-slate-800">{user.username}</span>
                        <span className="block text-xs text-slate-500">{user.email}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 px-2 py-1 rounded-full text-xs font-semibold">
                          <span className="material-symbols-outlined text-[14px]">badge</span>
                          {user.roleLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {user.isActive ? (
                          <span className="inline-flex items-center gap-1 bg-green-100 text-green-800 px-2 py-1 rounded-full text-xs font-semibold">
                            <span className="material-symbols-outlined text-[14px]">check_circle</span>
                            Activo
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 bg-red-100 text-red-800 px-2 py-1 rounded-full text-xs font-semibold">
                            <span className="material-symbols-outlined text-[14px]">block</span>
                            Desactivado
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
                            onClick={() => openEditForm(user)}
                            title="Editar usuario"
                            className="p-2 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[18px]">edit</span>
                          </button>
                          <button
                            onClick={() => {
                              setPasswordUserId(user.id);
                              setNewPassword('');
                              setConfirmPassword('');
                              setShowForm(false);
                            }}
                            title="Cambiar contraseña"
                            className="p-2 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[18px]">key</span>
                          </button>
                          <button
                            onClick={() => handleResetPassword(user)}
                            title="Restablecer contraseña (genera una temporal)"
                            className="p-2 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[18px]">autorenew</span>
                          </button>
                          <button
                            onClick={() => handleToggleActive(user)}
                            disabled={self}
                            title={
                              self
                                ? 'No puedes desactivar tu propia cuenta'
                                : user.isActive
                                  ? 'Desactivar usuario'
                                  : 'Activar usuario'
                            }
                            className="p-2 text-slate-600 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <span className="material-symbols-outlined text-[18px]">
                              {user.isActive ? 'person_off' : 'person_check'}
                            </span>
                          </button>
                          <button
                            onClick={() => handleDelete(user)}
                            disabled={self}
                            title={self ? 'No puedes eliminar tu propia cuenta' : 'Eliminar usuario'}
                            className="p-2 text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <span className="material-symbols-outlined text-[18px]">delete</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-slate-500">
        Las contraseñas se guardan solo como hash en este dispositivo. Si restableces una contraseña,
        compártela con el usuario por un canal seguro y pídele que la cambie al entrar. Para cambiar tu
        propia contraseña, usa el restablecimiento desde esta pantalla.
      </p>
    </div>
  );
};
