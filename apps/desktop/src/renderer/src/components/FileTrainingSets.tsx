import { useEffect, useState } from 'react';
import type { TrainingSetRef } from '@assetforge/contracts';
import { call } from '../api';
import { OPEN_TRAINING_SET_TITLE, TRAINING_SETS_LABEL } from '../labels/training-sets';
import { PANEL_TITLE } from '../ui';
import { Link } from './Link';

// The training sets of a file in the details column.

/** The props of `FileTrainingSets`. */
interface Props {
  /** The file. */
  fileId: string;
  /** Opens a set; absent shows the names as plain text. */
  onOpenSet?(setId: string): void;
  /** Changes when sets were added to; the list loads again. */
  reloadToken?: number;
}

/**
 * The training sets a file is in, as links. Nothing shows while the list loads, when it is empty or when it could not
 * be loaded.
 *
 * @param props the file and the callback that opens a set
 * @returns the section, or nothing
 */
export function FileTrainingSets({ fileId, onOpenSet, reloadToken }: Props) {
  const [loaded, setLoaded] = useState<{ fileId: string; sets: readonly TrainingSetRef[] } | null>(null);

  useEffect(() => {
    let live = true;
    call('trainingSets:forFile', { fileId }).then(
      (sets) => {
        if (live) setLoaded({ fileId, sets });
      },
      // Without an answer the block stays absent; the file itself is unaffected.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [fileId, reloadToken]);

  if (loaded === null || loaded.fileId !== fileId || loaded.sets.length === 0) return null;
  return (
    <section aria-label={TRAINING_SETS_LABEL} className="space-y-2">
      <h3 className={PANEL_TITLE}>{TRAINING_SETS_LABEL}</h3>
      <ul className="min-w-0 space-y-1 text-sm">
        {loaded.sets.map((set) => (
          <li key={set.id} className="break-words">
            {onOpenSet === undefined ? (
              <span>{set.name}</span>
            ) : (
              <Link onFollow={() => onOpenSet(set.id)} title={OPEN_TRAINING_SET_TITLE}>
                {set.name}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
