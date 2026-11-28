import { X } from 'lucide-react';
import { useState } from 'react';
import { ApiError, call } from '../api';
import { useLoad } from '../hooks/useLoad';
import {
  DELETED_PROJECT_LABEL,
  PROJECT_FILTER_LABEL,
  PROJECT_FILTER_TITLE,
  UNREADABLE_PROJECT_LABEL,
  removeProjectFilterLabel,
} from '../labels';
import { CHIP_BUTTON, FILTER_CHIP } from '../ui';
import { ProjectPicker } from './ProjectPicker';

// The project filter of the asset gallery: a search-driven picker, and the chosen project as a chip.

interface Props {
  /** The chosen project's id, '' for none. */
  projectId: string;
  /** Chooses a project, '' clears the filter. */
  onChange(projectId: string): void;
}

/** A picked project, so its name shows without another request. */
interface Picked {
  id: string;
  name: string;
}

/** What the chip of the chosen project shows. */
interface ChipName {
  /** The project's name or a fallback; '' while unknown. */
  name: string;
  /** Why the name could not be read; null when it could. */
  failure: string | null;
}

/**
 * Reads the name of the project `id`; a project deleted meanwhile answers the fallback name.
 *
 * @param id the project
 * @returns the name; rejects with any other failure
 */
async function readProjectName(id: string): Promise<string> {
  try {
    return (await call('projects:get', { id })).name;
  } catch (error) {
    if (error instanceof ApiError && error.code === 'not_found') return DELETED_PROJECT_LABEL;
    throw error;
  }
}

/**
 * The name of the chosen project: the picked one at once, otherwise read through `projects:get` (a filter restored
 * from the list state or set by Show all may name a project no loaded page holds). A project deleted meanwhile and
 * one that cannot be read show a fallback, so the chip can still be named and removed.
 *
 * @param projectId the chosen project's id, '' for none
 * @param picked the project picked last in this filter
 * @returns the name and the failure of the read
 */
function useProjectName(projectId: string, picked: Picked | null): ChipName {
  const known = picked !== null && picked.id === projectId;
  const lookup = useLoad(
    () => (projectId === '' || known ? Promise.resolve(null) : readProjectName(projectId)),
    [projectId, known],
  );
  if (known) return { name: picked.name, failure: null };
  if (lookup.data !== null) return { name: lookup.data, failure: null };
  if (lookup.error !== null) return { name: UNREADABLE_PROJECT_LABEL, failure: lookup.error };
  return { name: '', failure: null };
}

/**
 * The project filter: a picker while no project is chosen, then a chip with the project's name and a remove button.
 *
 * @param props the chosen project and its change
 * @returns the filter
 */
export function ProjectFilter({ projectId, onChange }: Props) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const { name, failure } = useProjectName(projectId, picked);
  if (projectId === '') {
    return (
      <ProjectPicker
        label={PROJECT_FILTER_LABEL}
        title={PROJECT_FILTER_TITLE}
        onPick={(project) => {
          setPicked({ id: project.id, name: project.name });
          onChange(project.id);
        }}
      />
    );
  }
  return (
    <span className={`${FILTER_CHIP} max-w-64`} title={PROJECT_FILTER_TITLE}>
      <span className="truncate" title={failure ?? undefined}>
        {name}
      </span>
      <button
        type="button"
        aria-label={removeProjectFilterLabel(name)}
        onClick={() => onChange('')}
        className={`-mr-1 ${CHIP_BUTTON}`}
      >
        <X size={14} aria-hidden />
      </button>
    </span>
  );
}
