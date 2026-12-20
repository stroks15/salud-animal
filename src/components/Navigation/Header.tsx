import React from 'react';
import { ActiveModule } from './Sidebar';
import { getSubmodulesForModule } from './submodulesConfig';
import { MenuDesplegable } from '../Common/MenuDesplegable';

export { getSubmodulesForModule };

interface HeaderProps {
  activeModule: ActiveModule;
  activeSubmodule: string;
  setActiveSubmodule: (submodule: string) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  isSidebarCollapsed?: boolean;
  isMobile?: boolean;
  onOpenMobileNav?: () => void;
  lowStockCount?: number;
  onToggleAlerts?: () => void;
  theme?: 'light' | 'dark';
  syncStatus?: 'en-linea' | 'sincronizando' | 'sin-conexion' | 'error';
  lastSyncAt?: string | null;
  onToggleTheme?: () => void;
}

export const Header: React.FC<HeaderProps> = React.memo(({
  activeModule,
  activeSubmodule,
  setActiveSubmodule,
  searchQuery,
  setSearchQuery,
  isSidebarCollapsed = false,
  isMobile = false,
  onOpenMobileNav,
  lowStockCount = 0,
  onToggleAlerts,
  theme = 'light',
  syncStatus = 'en-linea',
  lastSyncAt,
  onToggleTheme
}) => {
  const submodules = getSubmodulesForModule(activeModule);
  const isDark = theme === 'dark';

  const submoduleButtons = submodules.map((sub) => {
    const isActive = activeSubmodule === sub.id;
    return (
      <button
        key={sub.id}
        onClick={() => setActiveSubmodule(sub.id)}
        aria-current={isActive ? 'page' : undefined}
        className={`px-3.5 py-2.5 min-h-[44px] rounded-xl transition-all font-label-md text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
          isActive
            ? 'bg-secondary text-on-secondary shadow-md font-semibold'
            : 'text-on-primary hover:bg-primary/40 font-medium'
        }`}
      >
        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">{sub.icon}</span>
        <span>{sub.label}</span>
      </button>
    );
  });

  const syncLabel = syncStatus === 'sincronizando' ? 'Sincronizando…'
    : syncStatus === 'sin-conexion' ? 'Sin conexión'
    : syncStatus === 'error' ? 'Error de sincronización'
    : lastSyncAt ? `En línea · ${lastSyncAt}` : 'En línea';
  const syncIndicator = (
    <span className="hidden sm:inline-flex items-center gap-1 text-sm font-semibold text-on-primary/90" title="Estado de sincronización en línea" role="status" aria-label={`Sincronización: ${syncLabel}`}>
      <span className={`w-2 h-2 rounded-full ${syncStatus === 'en-linea' ? 'bg-green-300' : syncStatus === 'sincronizando' ? 'bg-yellow-300 animate-pulse' : 'bg-red-300'}`} />
      {syncLabel}
    </span>
  );

  // Menú de tema con Radix (MenuDesplegable): claro/oscuro con
  // palomita en el activo. onToggleTheme sigue siendo el único
  // callback: solo se llama si se elige el tema contrario.
  const themeButton = (
    <MenuDesplegable
      etiquetaBoton={`Tema de la aplicación: ${isDark ? 'oscuro' : 'claro'}. Cambiar tema`}
      tituloBoton="Tema de la aplicación"
      iconoBoton={isDark ? 'light_mode' : 'dark_mode'}
      claseBoton="text-on-primary hover:bg-primary dark:hover:bg-white/10 p-2 min-h-[44px] min-w-[44px] rounded-full transition-colors flex items-center justify-center cursor-pointer"
      opciones={[
        { id: 'light', etiqueta: 'Modo claro', icono: 'light_mode', seleccionado: !isDark },
        { id: 'dark', etiqueta: 'Modo oscuro', icono: 'dark_mode', seleccionado: isDark },
      ]}
      alSeleccionar={(id) => {
        if ((id === 'dark') !== isDark) onToggleTheme?.();
      }}
    />
  );

  const notificationsButton = (
    <button
      onClick={onToggleAlerts}
      className="text-on-primary hover:bg-primary p-2 min-h-[44px] min-w-[44px] rounded-full transition-colors relative flex items-center justify-center cursor-pointer"
      title={lowStockCount > 0 ? `${lowStockCount} alertas de stock activo` : "Notificaciones"}
      aria-label={lowStockCount > 0 ? `${lowStockCount} alertas de stock activo` : "Notificaciones"}
    >
      <span className="material-symbols-outlined text-[22px]" aria-hidden="true">notifications</span>
      {lowStockCount > 0 && (
        <span aria-hidden="true" className="absolute top-1.5 right-1.5 bg-error text-on-error text-[11px] font-bold min-w-5 h-5 px-0.5 rounded-full flex items-center justify-center shadow-xs">
          {lowStockCount}
        </span>
      )}
    </button>
  );

  if (isMobile) {
    return (
      <header className="fixed top-0 left-0 right-0 bg-primary-container dark:bg-on-primary-fixed z-30 shadow-lg flex flex-col">
        {/* Fila 1: Menú hamburguesa, marca y notificaciones */}
        <div className="h-16 shrink-0 flex items-center justify-between pr-md">
          <div className="h-full flex items-center gap-xs px-sm">
            <button
              onClick={onOpenMobileNav}
              className="text-on-primary min-h-[44px] min-w-[44px] flex items-center justify-center p-2 rounded-xl hover:bg-primary/40 transition-colors cursor-pointer"
              title="Abrir menú"
              aria-label="Abrir menú de módulos"
            >
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">menu</span>
            </button>
            <span className="font-headline-sm text-on-primary text-[19px] font-bold truncate">Salud Animal</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {themeButton}
            {notificationsButton}
          </div>
        </div>

        {/* Fila 2: Submódulos a todo el ancho, con scroll horizontal fluido y sin cortar texto */}
        {submodules.length > 0 && (
          <nav aria-label="Submódulos" className="min-h-12 shrink-0 flex items-center gap-2 px-3 py-1 overflow-x-auto scrollbar-hide border-t border-white/20 whitespace-nowrap">
            {submoduleButtons}
          </nav>
        )}
      </header>
    );
  }

  return (
    <header className="fixed top-0 left-0 right-0 h-16 bg-primary-container dark:bg-on-primary-fixed z-30 flex items-center justify-between shadow-lg pr-md">
      {/* Brand / Logo Section (Abarca el ancho de la sidebar y se separa con línea blanca) */}
      <div className={`h-full flex items-center gap-xs border-r border-white/60 dark:border-white/20 transition-all duration-300 shrink-0 ${
        isSidebarCollapsed ? 'w-16 justify-center px-xs' : 'w-64 px-md justify-start'
      }`}>
        <span className="font-headline-sm text-on-primary text-[19px] font-bold truncate">
          {isSidebarCollapsed ? 'SA' : 'Salud Animal'}
        </span>
      </div>

      {/* Top Header Submodules Bar (Separado con línea blanca del logo) */}
      <nav aria-label="Submódulos" className="flex items-center gap-xs px-md overflow-x-auto scrollbar-hide flex-1 min-w-0">
        {submoduleButtons}
      </nav>

      {/* Notifications Bell Button */}
      <div className="flex items-center gap-sm shrink-0">
        {syncIndicator}
        {themeButton}
        {notificationsButton}
      </div>
    </header>
  );
});
