import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { file } from './files.js';

// The image captions of files: one caption per file and at most one waiting caption proposal.

/**
 * The caption of a file. `origin` is `ai` or `manual`; provider name, model and prompt name are set for `ai` and null
 * for `manual`.
 */
export const fileCaption = sqliteTable('file_caption', {
  fileId: text('file_id')
    .primaryKey()
    .references(() => file.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  origin: text('origin').notNull(),
  providerName: text('provider_name'),
  model: text('model'),
  promptName: text('prompt_name'),
  updatedAt: text('updated_at').notNull(),
});

/** A caption a job proposed in place of a manual one; one per file, replaced by the next one. */
export const fileCaptionProposal = sqliteTable('file_caption_proposal', {
  fileId: text('file_id')
    .primaryKey()
    .references(() => file.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  providerName: text('provider_name').notNull(),
  model: text('model').notNull(),
  promptName: text('prompt_name').notNull(),
  createdAt: text('created_at').notNull(),
});
