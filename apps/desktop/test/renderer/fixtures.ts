import {
  ANALYSIS_TAG_LIMIT_DEFAULT,
  type AnalysisPrompt,
  type AssetSummary,
  type FileRecord,
  type IpcResponse,
  type ProjectSummary,
  type TagAssignment,
  type TagOrigin,
  type TrashedAsset,
} from '@assetforge/contracts';

let counter = 0;
/** Deterministic, unique UUID-shaped ids. */
export function nextId(): string {
  counter += 1;
  return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, '0')}`;
}

const NOW = '2026-01-01T00:00:00.000Z';

export function assetSummary(p: Partial<AssetSummary> = {}): AssetSummary {
  return {
    id: nextId(),
    name: 'Asset',
    typeId: nextId(),
    description: '',
    status: 'draft',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    projectCount: 0,
    fileCount: 0,
    workflowProgress: null,
    coverFileId: null,
    tags: [],
    coverTags: [],
    ...p,
  };
}

export function fileRecord(p: Partial<FileRecord> = {}): FileRecord {
  return {
    id: nextId(),
    storageId: nextId(),
    assetId: null,
    assetName: null,
    assetTrashed: false,
    role: null,
    originalName: 'file.png',
    relativePath: 'files/file.png',
    mimeType: 'image/png',
    sizeBytes: 1024,
    sha256: 'a'.repeat(64),
    status: 'complete',
    error: null,
    importedAt: NOW,
    previewable: true,
    // A raster image has a thumbnail; a fixture that turns the preview off loses it unless it says otherwise.
    thumbnail: p.previewable ?? true,
    openable: true,
    kind: 'image',
    width: null,
    height: null,
    durationMs: null,
    tags: [],
    hasProposal: false,
    captionOrigin: null,
    hasCaptionProposal: false,
    deletedAt: null,
    trashedAssetId: null,
    trashedAssetName: null,
    trashedRole: null,
    ...p,
  };
}

/** A file in the trash: deleted, without an asset or a role (the origin comes through `p`). */
export function trashedRecord(p: Partial<FileRecord> = {}): FileRecord {
  return fileRecord({ deletedAt: NOW, ...p, assetId: null, role: null });
}

/** A completely imported file without a preview (e.g. `.pdf`, `.blend`). */
export function nonImageRecord(originalName: string, p: Partial<FileRecord> = {}): FileRecord {
  return fileRecord({
    originalName,
    relativePath: `files/${originalName}`,
    mimeType: 'application/octet-stream',
    previewable: false,
    thumbnail: false,
    kind: originalName.endsWith('.pdf') ? 'document' : 'model',
    ...p,
  });
}

/** A completely imported MP4 video: a thumbnail from one frame, no image preview. */
export function videoRecord(p: Partial<FileRecord> = {}): FileRecord {
  return fileRecord({
    originalName: 'clip.mp4',
    relativePath: 'files/clip.mp4',
    mimeType: 'video/mp4',
    previewable: false,
    thumbnail: true,
    openable: true,
    kind: 'video',
    ...p,
  });
}

export function projectSummary(p: Partial<ProjectSummary> = {}): ProjectSummary {
  return {
    id: nextId(),
    name: 'Project',
    description: '',
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    assetCount: 0,
    imageCount: 0,
    ...p,
  };
}

export function tagOf(displayName: string, origin: TagOrigin = 'manual'): TagAssignment {
  return { name: displayName.toLowerCase(), displayName, origin };
}

export function pageOf<T>(items: T[], total: number = items.length): { items: T[]; total: number } {
  return { items, total };
}

export const NONE_SKIPPED: IpcResponse<'analysis:enqueue'>['skipped'] = {
  notFound: 0,
  notAnalysable: 0,
  alreadyQueued: 0,
  alreadyAnalysed: 0,
};

/** Stand-ins for the built-in texts the main process resets a prompt to. */
export const BUILT_IN_TAGGING_TEXT = 'Built-in tagging text';
export const BUILT_IN_IMAGE_PROMPT_TEXT = 'Built-in image prompt text';

type TaggingPrompt = Extract<AnalysisPrompt, { purpose: 'tagging' }>;
type ImagePrompt = Extract<AnalysisPrompt, { purpose: 'image_prompt' }>;

export function taggingPrompt(p: Partial<Omit<TaggingPrompt, 'purpose'>> = {}): TaggingPrompt {
  return {
    id: nextId(),
    purpose: 'tagging',
    name: 'Default',
    text: BUILT_IN_TAGGING_TEXT,
    maxTags: ANALYSIS_TAG_LIMIT_DEFAULT,
    ...p,
  };
}

export function imagePrompt(p: Partial<Omit<ImagePrompt, 'purpose'>> = {}): ImagePrompt {
  return { id: nextId(), purpose: 'image_prompt', name: 'Default', text: BUILT_IN_IMAGE_PROMPT_TEXT, ...p };
}

export const BUILT_IN_CAPTION_TEXT = 'Built-in caption text';
type CaptionPrompt = Extract<AnalysisPrompt, { purpose: 'caption' }>;

export function captionPrompt(p: Partial<Omit<CaptionPrompt, 'purpose'>> = {}): CaptionPrompt {
  return { id: nextId(), purpose: 'caption', name: 'Default', text: BUILT_IN_CAPTION_TEXT, ...p };
}

/** An asset in the trash as `assets:listTrashed` lists it. */
export function trashedAsset(p: Partial<TrashedAsset> = {}): TrashedAsset {
  return { id: nextId(), name: 'Old asset', typeId: nextId(), deletedAt: NOW, fileCount: 0, coverFileId: null, ...p };
}
