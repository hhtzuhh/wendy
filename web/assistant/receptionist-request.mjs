// A turn has no persistent side effects. Filing uses a separate, idempotent workspace request.
export async function requestTurn(input, signal, waitForRetry, runTurn) {
  for (;;) {
    signal.throwIfAborted();
    try {
      return await runTurn(input, signal);
    } catch (error) {
      signal.throwIfAborted();
      await waitForRetry(error.message || 'The receptionist connection was interrupted.');
    }
  }
}
