import { SITE_MAX_FILES, SITE_MAX_PAGES, type SiteCrawlProblemReason } from '@assetforge/contracts';

/** The import from a gallery through a site profile (SiteImportDialog) and its entry buttons. */
export const SITE_IMPORT_LABEL = 'Import from site';
export const SITE_PROFILE_LABEL = 'Profile';
export const NEW_SITE_PROFILE_OPTION = 'New profile';
export const NEW_SITE_PROFILE_LABEL = 'New';
export const NEW_SITE_PROFILE_TITLE = 'Adds a profile';
export const SITE_PROFILE_NAME_LABEL = 'Name';
export const SITE_ADDRESS_LABEL = 'Site address';
export const SITE_ADDRESS_TITLE = 'Any address of the site; the profile reads only this site and its subdomains';
export const SITE_LABEL = 'Site';
export const THUMBNAILS_XPATH_LABEL = 'Thumbnails XPath';
export const THUMBNAILS_XPATH_TITLE = 'Selects the links of the gallery';
export const PAGINATION_XPATH_LABEL = 'Pagination XPath';
export const PAGINATION_XPATH_TITLE = 'Selects the links to further gallery pages; empty for one page';
export const FILE_XPATH_LABEL = 'File XPath';
export const FILE_XPATH_TITLE = 'Selects the file on a detail page; empty when a gallery link is the file';
/** Labels and guidance for independent detail extraction rules. */
export const SITE_FILE_RULE_TEXT = {
  add: 'Add extraction rule',
  remove: 'Remove rule',
  result: 'Result XPath',
  resultHint:
    'Selects href, src, an attribute/text node or a single CSS background image. Also waits for this result after a click.',
  click: 'Click before extraction',
  clickXPath: 'Click XPath',
  clickHint:
    'Clicks the first matching HTML element once. If absent, this rule is skipped. An activated rule must return an original before the page timeout.',
  hint: 'Use separate rules for images and videos. Only enable clicks for elements that open the original.',
};
export const SITE_KINDS_LABEL = 'Kinds';
export const MIN_SIZE_LABEL = 'Min. size';
export const MIN_SIZE_TITLE = 'In KB; smaller files are not kept';
export const URL_CONTAINS_LABEL = 'URL contains';
export const URL_CONTAINS_TITLE = 'A file address must contain this text, regardless of case';
export const MAX_PAGES_LABEL = 'Max. pages';
export const MAX_PAGES_TITLE = `Gallery pages read at most (${SITE_MAX_PAGES.min}–${SITE_MAX_PAGES.max})`;
export const MAX_FILES_LABEL = 'Max. files';
export const MAX_FILES_TITLE = `File URLs found at most (${SITE_MAX_FILES.min}–${SITE_MAX_FILES.max})`;
export const SAVE_SITE_PROFILE_TITLE = 'Saves the profile';
export const DELETE_SITE_PROFILE_TITLE = 'Deletes the profile and its login; asks first';
export const LOG_IN_LABEL = 'Log in';
export const LOG_IN_TITLE = 'Opens the site in a window of the app to log in';
export const OPEN_SITE_LABEL = 'Open site';
export const OPEN_SITE_TITLE = 'Opens the site so you can pass its check; Resume then repeats the refused downloads';
export const GALLERY_URL_LABEL = 'Gallery URL';
export const GALLERY_URL_TITLE = 'The first page of the gallery';
export const SITE_TEST_LABEL = 'Test';
export const SITE_TEST_TITLE = 'Shows which files would be imported; downloads nothing';
export const SITE_IMPORT_TITLE = 'Queues the found files; needs a test of the saved profile and this address';
export const CRAWL_PROGRESS_LABEL = 'Test progress';
export const CRAWL_CANCEL_LABEL = 'Cancel';
export const CRAWL_CANCEL_TITLE = 'Stops the test and keeps what was found';
export const FOUND_FILES_LABEL = 'Found files';
export const SITE_QUEUE_LABEL = 'Queue extraction';
export const SITE_QUEUE_TITLE = 'Extracts URLs in the background; downloads start only after your review';
export const SITE_URLS_LABEL = 'Gallery URLs';
export const SITE_URLS_HINT =
  'One gallery URL per line. You can keep working while extraction continues in the background.';
export const SITE_TASKS_LABEL = 'Extractions';
export const SITE_TASKS_EMPTY = 'No extractions yet. Queue a gallery to get started.';
export const SITE_REVIEW_LABEL = 'Review results';
export const SITE_REVIEW_EMPTY = 'Select an extraction to see its progress or review its results.';
export const SITE_SKIP_NAMES_LABEL = 'Skip filenames already in this asset';
export const SITE_PRESENT_LABEL = 'Already present - filename';
export const SITE_UNKNOWN_NAME_LABEL = 'Filename determined during download';
export const SITE_AVAILABLE_LABEL = 'Ready to download';
export const SITE_IMPORT_SELECTED_LABEL = 'Import selected';
export const SITE_SELECT_ALL_LABEL = 'Select all eligible files';
export const SITE_CLEAR_SELECTION_LABEL = 'Clear selection';
export const SITE_INBOX_TARGET_LABEL = 'Inbox';
export const SITE_RESUME_LABEL = 'Resume extraction';
export const SITE_RETRY_LABEL = 'Retry extraction';
/** Saved extraction history can be removed independently of its download jobs. */
export const SITE_REMOVE_EXTRACTION_LABEL = 'Remove extraction';
export const SITE_REMOVE_EXTRACTION_TITLE = 'Remove extraction?';
export const SITE_REMOVE_EXTRACTION_DESCRIPTION =
  'Only saved extraction results are removed. Queued downloads continue in Jobs.';
export const SITE_REMOVE_ACTIVE_TITLE = 'Cancel this extraction before removing its saved results';
export const SITE_EDIT_PROFILE_LABEL = 'Edit profile';
export const SITE_EXTRACT_AGAIN_LABEL = 'Extract again';
export const SITE_PROFILE_CHANGES_HINT =
  'Profile changes apply to future extractions. Saved results keep their captured settings.';
export const SITE_SAVE_BEFORE_EXTRACT_HINT = 'Save this profile before extracting again.';
export const SITE_SAVE_BEFORE_SWITCH_HINT = 'Save your profile changes before editing another profile.';
export const SITE_PROFILE_UNAVAILABLE = 'This extraction profile no longer exists.';
export const SITE_DOWNLOADS_HINT = 'Queued downloads are tracked in Jobs.';
export const SITE_BACKGROUND_HINT = 'Extraction runs in the background. Review each result before importing.';
export const SITE_PARALLEL_LABEL = 'Parallel detail pages';
export const SITE_PARALLEL_TITLE = 'Independent browser pages used to resolve file URLs';
export const SITE_GAP_LABEL = 'Request interval (ms)';
export const SITE_GAP_TITLE = 'Minimum interval between page request starts for this site';
export const SITE_TIMEOUT_LABEL = 'Page timeout (seconds)';
export const SITE_TIMEOUT_TITLE = 'Maximum time allowed for a page to return usable URLs';
/** Fixed captions of extraction summaries and result controls. */
export const SITE_REVIEW_TEXT = {
  details: 'Extraction details',
  target: 'Target',
  newExtractions: 'New extractions',
  currentAsset: 'current asset',
  asset: 'Asset',
  importColumn: 'Import',
  fileColumn: 'File / source page',
  statusColumn: 'Status',
  previousFiles: 'Previous files',
  nextFiles: 'Next files',
  previousTasks: 'Previous extractions',
  nextTasks: 'Next extractions',
};

/**
 * The number of chosen candidates across all result pages.
 *
 * @param selected chosen URLs
 * @param total complete saved candidate count
 * @returns selection text
 */
export function selectedSiteFilesText(selected: number, total: number): string {
  return `${selected} of ${total} selected`;
}

/**
 * The outcome of explicitly importing reviewed candidates.
 *
 * @param queued newly queued downloads
 * @param imported already imported URLs
 * @param pending already queued URLs
 * @param invalid refused candidates
 * @returns the import outcome
 */
export function siteImportOutcomeText(queued: number, imported: number, pending: number, invalid: number): string {
  return `Queued ${queued} · Already imported ${imported} · Already queued ${pending} · Not imported ${invalid}`;
}
export const SITE_TASK_STATUS = {
  queued: 'Queued',
  running: 'Extracting',
  waiting: 'Waiting for login',
  ready: 'Ready for review',
  failed: 'Failed',
  cancelled: 'Cancelled',
  imported: 'Import queued',
  completed: 'Completed',
  import_failed: 'Needs attention',
  already_imported: 'Already present',
} as const;

/**
 * '3 pages, 40 files'.
 *
 * @param pages the number of gallery pages read so far
 * @param files the number of files found so far
 * @returns the progress text of a running test
 */
export function crawlProgressText(pages: number, files: number): string {
  return `${pages} pages, ${files} files`;
}

/**
 * 'Delete profile Shop?'.
 *
 * @param name the site profile's name
 * @returns the title of the delete confirmation
 */
export function deleteSiteProfileTitle(name: string): string {
  return `Delete profile ${name}?`;
}

/** The count lines of a test answer, in their order: 'Pages 3'. Pages and Files always, the others above 0. */
export const SITE_CRAWL_COUNT_LABELS = {
  pages: 'Pages',
  files: 'Files',
  duplicates: 'Duplicates',
  filtered: 'Filtered',
  disallowed: 'Disallowed',
  invalid: 'Not usable',
  offSite: 'Off site',
  pageFailures: 'Page failures',
} as const;
/** Why a test stopped early, and the mark of a cancelled one. */
export const CRAWL_TRUNCATED_LABELS = { pages: 'Stopped at Max. pages', files: 'Stopped at Max. files' } as const;
export const CRAWL_CANCELLED_LABEL = 'Cancelled';

/** The list of why pages or addresses of a test gave nothing. */
export const CRAWL_PROBLEMS_LABEL = 'Problems';

/**
 * 'and 12 more': the problems the answer only counted.
 *
 * @param count the number of problems left out of the list
 * @returns the closing line of the problem list
 */
export function moreProblemsText(count: number): string {
  return `and ${count} more`;
}

/** One problem line per reason; `detail` is the host, the status or the found value (spec "Diagnostics"). */
export const CRAWL_PROBLEM_TEXTS: Record<SiteCrawlProblemReason, (detail: string) => string> = {
  no_thumbnails: () => 'No thumbnail matched on this page',
  no_file: () => 'No file matched on this page',
  timeout: () => 'The page did not finish loading',
  left_site: (host) => (host === '' ? 'Redirected off the site' : `Redirected to ${host}`),
  http_error: (status) => `The site answered HTTP ${status}`,
  load_failed: () => 'The page could not be loaded',
  robots_disallowed: () => 'Disallowed by robots.txt',
  robots_unavailable: (host) =>
    host === '' ? 'robots.txt could not be read' : `robots.txt of ${host} could not be read`,
  invalid_link: (value) => `Not a usable link: ${value}`,
  off_site: () => 'Link leaves the site',
  filtered_kind: () => 'Left out by the kinds filter',
  filtered_text: () => 'Left out by the address filter',
};

/** The headline of a test that found no file. */
export const NO_FILES_FOUND_LABEL = 'No files found';
export const NO_THUMBNAILS_HEADLINE =
  'No thumbnail matched. The login may have expired, or the expression does not fit';

/**
 * 'The site redirected to login.example.com. Log in again'.
 *
 * @param host the host the page was redirected to, or '' when unknown
 * @returns the headline of a test that left the site
 */
export function leftSiteHeadline(host: string): string {
  return host === '' ? 'The site redirected elsewhere. Log in again' : `The site redirected to ${host}. Log in again`;
}

/**
 * 'The site refused the page (HTTP 403). Log in again'.
 *
 * @param status the HTTP status of the refused page
 * @returns the headline of a test whose page was refused
 */
export function refusedPageHeadline(status: string): string {
  return `The site refused the page (HTTP ${status}). Log in again`;
}
