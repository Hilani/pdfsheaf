# Contributing

Thank you for looking. Bug reports with a PDF that shows the problem are the most useful thing you can send. If the file is private, say so, and describe it.

## Set up

You need Node.js 22 or later.

```sh
npm ci
npm run build          # dist/ from src/ and wasm/pdfsheaf.wasm
npx playwright install chromium
npm run check          # types
npm test               # Node.js, Chromium and Cloudflare's runtime
```

`BROWSERS=chromium,firefox,webkit npm test` takes more browsers. `node tools/build-demo.mjs --serve` starts the demo page.

The TypeScript part needs nothing else: the WebAssembly file is in the repository.

## The engine

The engine in [engine/](engine) is written in [Blood](https://github.com/anomalyco/blood). To change it, install version 0.0.22, and clang and wasm-ld 18:

```sh
curl -fsSLO https://raw.githubusercontent.com/anomalyco/blood/v0.0.22/tools/install/install.sh
sh install.sh --version 0.0.22
node tools/build-wasm.mjs && npm run build
```

Commit the new `wasm/pdfsheaf.wasm` together with the source. CI builds it again and compares every byte, so use clang 18 (Ubuntu 24.04 has it). Add a line to
[engine/CHANGES.md](engine/CHANGES.md). Faults in bpypdf that are not ours are best fixed [there](https://github.com/qnoox/bpypdf) as well.

## Rules

- A change needs a test that fails without it. `npm run test:break` breaks the code in many places and checks that the tests notice.
- No dependencies in the package. No imports in the WebAssembly file. No `eval`.
- Loops over data from a file must not take n × n steps. `node test/fuzz/hostile.mjs` has files that try.
- Text from a PDF is hostile. It never becomes HTML, a path or a terminal code.
- Numbers in the documentation come from a script in this repository.

[docs/design.md](docs/design.md) explains how the parts fit together, and [docs/testing.md](docs/testing.md) how everything is tested.

## Releases

1. Set the version in `package.json` and write the changes into `CHANGELOG.md`.
2. Push a tag such as `v0.1.0`. GitHub Actions runs every test, builds the WebAssembly file from source, compares it, and publishes to npm with provenance.
   There is no npm key in the repository: npm trusts the workflow [release.yml](.github/workflows/release.yml). The job that publishes gets a finished
   package and runs no tools, so a bad development dependency cannot publish anything.
