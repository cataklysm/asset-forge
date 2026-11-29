import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import type { FileRole } from '@assetforge/contracts';

/** One workspace visit's remembered import roles and navigation callbacks. */
interface ImportPreferences {
  roles: Map<string, FileRole>;
  onJobs?(): void;
  onExtractions?(): void;
}

const ImportPreferencesContext = createContext<ImportPreferences | null>(null);

/**
 * Keeps roles within one workspace session; the shell keys this provider by workspace ID.
 * @param props navigation callbacks and workspace content
 * @returns the provider
 */
export function ImportPreferencesProvider({
  children,
  onJobs,
  onExtractions,
}: Omit<ImportPreferences, 'roles'> & { children: ReactNode }) {
  const roles = useRef(new Map<string, FileRole>());
  return (
    <ImportPreferencesContext.Provider value={{ roles: roles.current, onJobs, onExtractions }}>
      {children}
    </ImportPreferencesContext.Provider>
  );
}

/**
 * Remembers a role per asset without persisting settings or affecting browser role filters.
 * @param assetId current asset
 * @returns the selected role and its setter
 */
export function useImportRole(assetId: string): [FileRole, (role: FileRole) => void] {
  const preferences = useContext(ImportPreferencesContext);
  const [selected, setSelected] = useState(() => ({
    assetId,
    role: preferences?.roles.get(assetId) ?? ('reference' as FileRole),
  }));
  if (selected.assetId !== assetId) setSelected({ assetId, role: preferences?.roles.get(assetId) ?? 'reference' });
  return [
    selected.assetId === assetId ? selected.role : (preferences?.roles.get(assetId) ?? 'reference'),
    (role) => {
      preferences?.roles.set(assetId, role);
      setSelected({ assetId, role });
    },
  ];
}

/** @returns the current workspace's optional import navigation actions */
export function useImportNavigation(): Pick<ImportPreferences, 'onJobs' | 'onExtractions'> {
  return useContext(ImportPreferencesContext) ?? {};
}
