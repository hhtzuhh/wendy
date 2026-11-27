// A turn has no persistent side effects. Filing uses a separate, idempotent workspace request.
export async function requestTurn(input, signal, waitForRetry, send = fetch) {
  const body = JSON.stringify(input);
  for (;;) {
    signal.throwIfAborted();
    try {
      const response = await send('/api/receptionist', {
        method: 'POST', headers: {'Content-Type':'application/json'}, body, signal,
      });
      const packet = await response.json();
      if (!response.ok) throw Error(packet.error || 'The receptionist could not process this turn.');
      return packet;
    } catch (error) {
      signal.throwIfAborted();
      await waitForRetry(error.message || 'The receptionist connection was interrupted.');
    }
  }
}
