import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_CHOSEN_IDS } from '@assetforge/contracts';
import { call } from '../api';

/** What `useLiveFiles` offers. */
export interface LiveFiles {
  /** True when the file was read as live (neither trashed nor purged); false while unknown or not live. */
  isLive(fileId: string): boolean;
  /**
   * Reads again whether the file is live and records the answer.
   *
   * @returns resolves true when it is; false when it is not or the read failed
   */
  check(fileId: string): Promise<boolean>;
}

/** Which files were read so far, for one list. */
interface Known {
  /** The list the answers belong to. */
  key: string;
  /** Live (true) or not (false) per file id. */
  live: ReadonlyMap<string, boolean>;
}

/**
 * Reads which of `fileIds` are live: the workspace-wide file list leaves out the trash and knows no
 * purged file.
 *
 * @param fileIds the files, at most `MAX_CHOSEN_IDS`
 * @returns the answers per file; rejects when the read failed
 */
async function readLive(fileIds: readonly string[]): Promise<Map<string, boolean>> {
  const page = await call('files:list', {
    scope: { kind: 'all' },
    ids: [...fileIds],
    offset: 0,
    limit: fileIds.length,
  });
  const found = new Set(page.items.map((file) => file.id));
  return new Map(fileIds.map((id) => [id, found.has(id)]));
}

/**
 * The answers so far with `answers` added; answers for another list start a new set.
 *
 * @param current the answers so far
 * @param key the list the read was made for
 * @param answers the new answers
 * @returns the new state
 */
function withAnswers(current: Known, key: string, answers: ReadonlyMap<string, boolean>): Known {
  const kept = current.key === key ? [...current.live] : [];
  return { key, live: new Map([...kept, ...answers]) };
}

/**
 * Whether the files of a list are live, read in chunks of `MAX_CHOSEN_IDS` for the ids not read yet.
 * Another `key` forgets every answer, and an answer for an older key is dropped. A failed read leaves
 * its files unknown (not live) until the list changes.
 *
 * @param fileIds the files the list shows; read once per key
 * @param key the list; a change reads every file again
 * @returns the answers and a fresh check of one file
 */
export function useLiveFiles(fileIds: readonly string[], key: string): LiveFiles {
  const [known, setKnown] = useState<Known>({ key, live: new Map() });
  // The key in force and the ids asked for it; written in effects only.
  const asked = useRef<{ key: string; ids: Set<string> }>({ key, ids: new Set() });
  const idsText = [...new Set(fileIds)].sort().join(',');

  const record = useCallback((forKey: string, answers: ReadonlyMap<string, boolean>) => {
    if (asked.current.key === forKey) setKnown((old) => withAnswers(old, forKey, answers));
  }, []);

  useEffect(() => {
    if (asked.current.key !== key) asked.current = { key, ids: new Set() };
    const ids = idsText === '' ? [] : idsText.split(',').filter((id) => !asked.current.ids.has(id));
    for (const id of ids) asked.current.ids.add(id);
    for (let start = 0; start < ids.length; start += MAX_CHOSEN_IDS) {
      readLive(ids.slice(start, start + MAX_CHOSEN_IDS)).then(
        (answers) => record(key, answers),
        () => {},
      );
    }
  }, [idsText, key, record]);

  const check = useCallback(
    (fileId: string) =>
      readLive([fileId])
        .catch(() => new Map([[fileId, false]]))
        .then((answers) => {
          record(key, answers);
          return answers.get(fileId) === true;
        }),
    [key, record],
  );
  const isLive = (fileId: string) => known.key === key && known.live.get(fileId) === true;
  return { isLive, check };
}
