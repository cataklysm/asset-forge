/** The screen the workspace shell shows, with the id of the item it shows where it has one. */
export type View =
  | { name: 'assets' }
  | { name: 'asset'; id: string }
  | { name: 'projects'; projectGone?: true }
  | { name: 'project'; id: string }
  | { name: 'prompts'; id?: string }
  | { name: 'trainingSets'; id?: string }
  | { name: 'duplicates'; asset?: { id: string; name: string } }
  | { name: 'inbox' }
  | { name: 'trash' }
  | { name: 'jobs' }
  | { name: 'extractions' }
  | { name: 'settings'; section?: 'backup' };
