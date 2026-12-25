# Vendored dependency backports

These packages retain the upstream names and runtime APIs. Their private versions identify KoreaMonitor backports, not published upstream releases. Each project declares the local source directly and uses an npm `$` override to select it for every transitive consumer. `install-links=true` makes npm copy the package into each installation.

## Source and changes

`stream-json` starts from the npm 1.9.1 package, with its BSD-3-Clause license. Root and Pro select the private 1.9.2-koreamonitor.2 backport. Both `Assembler.js` value assignment paths create an own data property for `__proto__`, following the [upstream fix](https://github.com/uhop/stream-json/commit/2f2d35bbb547306991ded6487a279154d865a358). `filters/FilterBase.js` limits path-filter traversal to 1024 containers, following the [upstream depth guard](https://github.com/uhop/stream-json/commit/a869fb98aaef9225556f49901a8f55954ff856e6). Callers may lower `maxDepth` but cannot raise or disable the ceiling. The guard applies while checking paths; matched subtrees may still pass or be skipped without path reconstruction. The backport preserves the CommonJS import paths and streaming API used by `jayson`; upstream 3.6.0 changes those contracts. Its package manifest removes lifecycle scripts and development dependencies. The other upstream files remain unchanged. The 1.x package has no JSONC parser, JSONC verifier, or FlexAssembler.

## Updating

Bump the private package version and regenerate the affected lockfiles whenever its source changes, then run `node --test tests/dependency-backports.test.mjs tests/dependency-security-regression.test.mjs` after a clean install. When upstream publishes a compatible fix, replace the local dependency with it, remove the `$` override and delete the vendor directory.
