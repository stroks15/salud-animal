import React from 'react';
import { openPrivateFile } from '../../domain/services/privateStorageService';

interface PrivateFileLinkProps {
  value?: string | null;
  className?: string;
  title?: string;
  downloadName?: string;
  children: React.ReactNode;
}

/**
 * Enlace para comprobantes/adjuntos del bucket privado. La referencia
 * guardada puede ser una ruta o una URL pública anterior; al hacer clic se
 * genera una URL firmada temporal.
 */
export const PrivateFileLink: React.FC<PrivateFileLinkProps> = ({
  value,
  className,
  title,
  downloadName,
  children
}) => {
  if (!value) return null;
  return (
    <a
      href="#"
      className={className}
      title={title}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void openPrivateFile(value, downloadName);
      }}
    >
      {children}
    </a>
  );
};
