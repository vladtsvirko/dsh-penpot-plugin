/**
 * Cooperative cancellation for Penpot tool executions.
 *
 * `exec.signal` is carried through tool bodies with AsyncLocalStorage, so the
 * HTTP backend and both browser renderers observe the same signal without
 * threading a parameter through every helper.
 *
 * @module dsh-penpot-plugin/signal
 */

import { AsyncLocalStorage } from 'node:async_hooks'

const signals = new AsyncLocalStorage<AbortSignal | undefined>()

/** Cancellation signal of the tool execution in this async context. */
export const currentSignal = (): AbortSignal | undefined => signals.getStore()

/** Run one tool body with its execution signal in scope. */
export const runWithSignal = <T>(signal: AbortSignal | undefined, run: () => T): T =>
  signals.run(signal, run)

/** Throw the execution's cancellation reason when already aborted. */
export const throwIfAborted = (signal: AbortSignal | undefined = currentSignal()): void => {
  signal?.throwIfAborted()
}

/** Reject as soon as the signal aborts, even when the wrapped promise ignores it. */
export const abortable = <T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined = currentSignal(),
): Promise<T> => {
  if (signal === undefined) return promise
  if (signal.aborted) {
    promise.catch(() => undefined)
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}
