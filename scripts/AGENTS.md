# scripts

Commands a person or CI runs. Root `AGENTS.md` applies.

- `collect.ts` is `npm run collect:personal -- road-cctv | region-stats [--offline]`. It calls the same code as the server (`server/`) and writes the same store; do not add a second copy of fetching or parsing here.
- A check belongs here only if CI or a git hook runs it and it still guards something. A check must fail when it finds nothing to check.
