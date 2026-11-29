import type {
  DuplicateDetail,
  DuplicatePage,
  DuplicateQuery,
  DuplicateStatus,
  ImageFingerprint,
} from '@assetforge/contracts';

/** Durable image signatures and review decisions; catalog searches execute off the main thread. */
export interface DuplicateRepository {
  prepare(): Promise<number>;
  pending(): Promise<{ sha256: string; relativePath: string }[]>;
  put(sha256: string, fingerprint: ImageFingerprint | null): Promise<void>;
  stats(): Promise<DuplicateStatus>;
  setPaused(paused: boolean): Promise<void>;
  retryUnavailable(): Promise<void>;
  /** Clears cached fingerprints, optionally restores dismissed pairs and resumes indexing. */
  reset(clearDismissed: boolean): Promise<void>;
  ignore(left: string, right: string, ignored: boolean): Promise<void>;
  search(query: DuplicateQuery): Promise<DuplicatePage>;
  group(query: DuplicateQuery & { id: string }): Promise<DuplicateDetail>;
  dispose(): Promise<void>;
}
