---
name: add-rpc-endpoint
description: Add or change an RPC of the KoreaService contract - proto, code generation, thin handler in api/, work in server/, screen client, tests. Use when the screen needs to ask the server something new.
metadata:
  internal: true
---

# Add an RPC

Example and commands: [docs/CONTRIBUTING.md](../../../docs/CONTRIBUTING.md#rpc-추가).

1. Add the messages and the `GET` rpc to `KoreaService` in `proto/koreamonitor/korea/v1/`. Time fields are `int64` epoch milliseconds with `INT64_ENCODING_NUMBER`.
2. `make generate` (or `buf generate` in `proto/` with the sebuf plugins on PATH). Never hand-edit `src/generated/`.
3. Thin handler in `api/`; the work in `server/`, through `cached()` with every request value in the key.
4. Missing numbers arrive as `0`: validate ranges in the server.
5. Call it from the screen through `src/korea/api.ts`.
6. Verify: a handler test, `npm run test:data`, `npm run typecheck`, `npm run typecheck:api`, and the generated diff matches the proto change only.
