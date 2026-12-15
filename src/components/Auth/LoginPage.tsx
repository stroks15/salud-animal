import React, { useState } from 'react';
import { authenticateUser, isDemoLoginEnabled, UserSession } from '../../domain/services/authService';

interface LoginPageProps {
  onLoginSuccess: (session: UserSession) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onLoginSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setIsLoading(true);

    try {
      const session = await authenticateUser(username, password);
      if (session) {
        onLoginSuccess(session);
      } else {
        setErrorMessage('Usuario o contraseña inválidos. Por favor verifique e intente de nuevo.');
      }
    } catch (err: any) {
      setErrorMessage('Error de autenticación con Supabase: ' + (err?.message || 'Verifique su conexión'));
    } finally {
      setIsLoading(false);
    }
  };


  return (
    <div className="flex flex-col min-h-screen w-full font-sans text-white select-none relative overflow-hidden" style={{ background: 'linear-gradient(to right, #1E3A8A, #1D4ED8)' }}>
      {/* Top Header */}
      <header className="w-full flex justify-between items-start p-6 md:p-8 absolute top-0 left-0 right-0 z-10">
        <div className="flex flex-col">
          <h1 className="text-3xl font-bold tracking-wide text-white">Salud Animal</h1>
          <p className="text-sm opacity-80 mt-1">Clínica Veterinaria · Urgencias 24 horas · Nezahualcóyotl</p>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-grow flex items-center justify-center p-4 my-auto z-10 pt-24 pb-20">
        {/* Login Card */}
        <div className="bg-white text-gray-800 rounded-3xl shadow-2xl p-6 md:p-8 w-full max-w-[500px]">
          {/* Card Header */}
          <div className="flex flex-col items-center mb-6">
            <div className="w-20 h-20 bg-white rounded-xl flex items-center justify-center mb-4 shadow-md overflow-hidden text-white">
              <img src="/logo.svg" alt="Clínica Veterinaria Salud Animal" className="w-20 h-20" />
            </div>
            <h2 className="text-2xl font-bold text-[#1E40AF]">Iniciar Sesión</h2>
            <p className="text-sm text-gray-500 mt-1">Ingrese sus credenciales corporativas para acceder</p>
          </div>

          {/* Error Banner */}
          {errorMessage && (
            <div className="mb-4 bg-red-100 border border-red-300 text-red-700 px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px]">error</span>
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Login Form */}
          <form method="post" onSubmit={handleSubmit} className="space-y-5">
            {/* Campo de usuario (solo usuario y contraseña, sin correo) */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-2" htmlFor="username">
                Usuario
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                  <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path>
                  </svg>
                </div>
                <input
                  id="username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="carlos"
                  required
                  className="block w-full pl-10 pr-3 py-3 border border-transparent rounded-lg text-gray-900 bg-[#EFF6FF] focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:border-transparent sm:text-sm font-medium"
                />
              </div>
            </div>

            {/* Password Field */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-2" htmlFor="password">
                Contraseña
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-gray-400">
                  <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path>
                  </svg>
                </div>
                <input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  className="block w-full pl-10 pr-10 py-3 border border-transparent rounded-lg text-gray-900 bg-[#EFF6FF] focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:border-transparent sm:text-sm font-medium tracking-normal"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(prev => !prev)}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-[#1E40AF] transition-colors cursor-pointer"
                  title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                >
                  <span className="material-symbols-outlined text-[20px]">
                    {showPassword ? 'visibility_off' : 'visibility'}
                  </span>
                </button>
              </div>
            </div>

            {/* Submit Button */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={isLoading}
                className="w-full flex justify-center items-center gap-2 py-3.5 px-4 border border-transparent rounded-xl text-sm font-semibold text-white bg-[#1E40AF] hover:bg-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#1E40AF] shadow-md hover:shadow-lg transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isLoading ? (
                  <>
                    <span className="material-symbols-outlined text-[18px] animate-spin">progress_activity</span>
                    <span>Verificando credenciales...</span>
                  </>
                ) : (
                  <span>Ingresar al sistema</span>
                )}
              </button>
            </div>
          </form>

          {/* Acceso demo + datos de la clínica */}
          <div className="mt-6 bg-blue-50 border border-blue-100 rounded-xl p-4 text-xs text-slate-700">
{isDemoLoginEnabled() && (
              <>
                <p className="font-bold text-[#1E40AF] mb-1">Acceso demo</p>
                <p>Carlos (Administrador), Luis (Recepción) o Veterinario</p>
                <p>Contraseña: <span className="font-mono font-semibold">SaludAnimal123</span></p>
              </>
            )}
            <p className={`${isDemoLoginEnabled() ? 'mt-3 ' : ''}font-bold text-[#1E40AF]`}>Clínica Veterinaria Salud Animal</p>
            <p>José Bernardo Couto 226, Nezahualcóyotl, Méx. · Tel. 55 7958 0706</p>
            <p>
              <a className="text-[#1E40AF] font-semibold underline" href="https://maps.app.goo.gl/WHg2VspmeGKHDkxG7" target="_blank" rel="noreferrer">
                Ver en Google Maps
              </a>
              {' · '}
              <a className="text-[#1E40AF] font-semibold underline" href="https://wa.me/525579580706" target="_blank" rel="noreferrer">
                WhatsApp de urgencias
              </a>
            </p>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="w-full flex flex-col items-center gap-1 sm:grid sm:grid-cols-3 sm:items-center p-6 md:p-8 absolute bottom-0 left-0 right-0 text-xs opacity-70 pointer-events-none text-center sm:text-left">
        <p className="">Salud Animal © 2026 • Todos los derechos reservados</p>
        <p className="font-semibold sm:text-center">Clínica Veterinaria Salud Animal · Urgencias 24 hrs</p>
        <p className="hidden sm:inline sm:text-right">Sistema Seguro SSL • Control de Accesos</p>
      </footer>
    </div>
  );
};
