/**
 * The body of a repository method that a later step of the asset trash feature implements.
 *
 * @returns never; the promise rejects
 */
export function notImplemented(): Promise<never> {
  return Promise.reject(new Error('not implemented'));
}
