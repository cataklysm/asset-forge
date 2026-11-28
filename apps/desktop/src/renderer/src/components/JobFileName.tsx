import type { JobView } from '@assetforge/contracts';
import { Link } from './Link';

/** The file names of the rows as links to their files. */
export interface FileLink {
  /** Whether the file is live; a trashed, purged or unknown one stays plain text. */
  isLive(fileId: string): boolean;
  /** Opens the file. */
  open(fileId: string): void;
}

/** The props of {@link FileName}. */
interface FileNameProps {
  job: JobView;
  /** The text shown: the name, or the address of a download without a file. */
  text: string;
  tabIndex: number;
  fileLink: FileLink;
}

/**
 * The file name of a job: a link to its file while the file is live, else plain text (also a download
 * without a file, which names its address).
 *
 * @param props the job, the text shown, the tab index and the file link
 * @returns the name
 */
export function FileName({ job, text, tabIndex, fileLink }: FileNameProps) {
  const fileId = job.fileId;
  if (fileId === null || job.fileName === null || !fileLink.isLive(fileId)) return text;
  return (
    <Link tabIndex={tabIndex} onFollow={() => fileLink.open(fileId)}>
      {text}
    </Link>
  );
}
