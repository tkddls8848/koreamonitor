# server

How the screen's questions are answered. Root `AGENTS.md` applies. `api/` says what can be asked and stays thin; the work is here. Design of store, cache and sources: [docs/system-reference.md](../docs/system-reference.md).

- Fetch only when asked (the camera list refresher is the exception). Put each agency's pacing, timeout and failure handling with its code in `sources/`, and go through `cached()` so concurrent requests run once.
- Keep the call pacing towards outside services. A quota answer must survive a restart. UTIC requests are never retried automatically.
- Keep failed, key missing and empty apart. Keep the last good data when an answer is partial.
- Change the key version when a stored shape changes.
- Never log request URLs or response bodies; some carry keys. `env.ts` is the only reader of `.env.local`.
- The HTTP server stays on loopback with its Host and origin checks (`http.ts`). There is no login.
- To add or change an RPC, load the `add-rpc-endpoint` skill; for a new source, `add-data-source`.
