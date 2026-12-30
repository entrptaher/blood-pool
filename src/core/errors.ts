/**
 * A request the store cannot carry out. Losing a claim is not one of these: it is an expected
 * outcome, always returned as `fenced_out` and never thrown.
 *
 *   bad_request  the input breaks the contract, e.g. an effect key that belongs to another job
 *   not_found    the job, step or effect does not exist
 *   conflict     an operator decision the current state no longer allows
 */
export class StoreError extends Error {
  override readonly name = 'StoreError';

  constructor(
    readonly code: 'bad_request' | 'not_found' | 'conflict',
    message: string,
  ) {
    super(message);
  }
}
