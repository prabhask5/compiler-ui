# Developing Typed Python Compiler UI

`CLAUDE.md` covers the rules; this page covers the commands.

## Prerequisites

| Tool | Version | Why |
|---|---|---|
| Node | 22 (`.nvmrc`) | the playground |
| Rust (rustup) | stable | the compiler, its tests, the WASM build |
| `wasm32-unknown-unknown` target | | the WASM build (`scripts/build-wasm.sh` adds it) |
| A C compiler (`cc`) on x86-64 | | linking native executables (the pa3 tests) |
| Python | 3.11+ | the compiler corpus test |
| Docker | 24+ | the image test (optional; CI runs it) |

No other local infrastructure is needed.

## Setup

```bash
git clone https://github.com/prabhask5/compiler-ui && cd compiler-ui
git config core.hooksPath .githooks   # the pre-push checks (skip if your global git config sets it)
npm ci
npm run wasm                          # builds the compiler into static/wasm/ (installs wasm-bindgen-cli once)
```

## Running it

```bash
npm run dev                           # http://localhost:5173
```

After changing the Rust compiler, run `npm run wasm` again and reload.

The compiler on its own:

```bash
cd typed-python-compiler
cargo build --release
./target/release/chocopy ../tests/compiler/pa3/call.py call && ./call
./target/release/chocopy ../tests/compiler/pa2/bad_assign.py --typed
```

## Tests

```bash
cargo test --manifest-path typed-python-compiler/Cargo.toml --workspace   # unit tests
python3 -m unittest -v tests.test_compiler_corpus                         # the corpus against the native compiler (builds it)
npm test                                                                  # the pa3 corpus through the playground's interpreter (builds the compiler)
standards run image                                                       # the production image (needs Docker)
npm run validate                                                          # svelte-check, ESLint, knip
```

Set `CHOCOPY=typed-python-compiler/target/release/chocopy` to skip the rebuild in the corpus tests.

Every test lives in `tests/` and is found and run by itself; nothing lists it. With [`standards`](https://github.com/prabhask5/standards#on-your-computer) installed, `standards suites` shows what is run, and `standards check` runs the format, the lint and the tests your change can affect, as the pre-push hook does before every push (skip it once with `git push --no-verify`). A corpus case that differs on purpose goes in `tests/compiler/known-differences.toml` with its reason.

`npm run format` and `cargo fmt` fix formatting.

## CI and deploys

Pull requests are tested by [prabhask5/standards](https://github.com/prabhask5/standards), which finds this repository's tests: format, lint, types and unused code of the site and of the Rust code, both corpora, and the image, which builds the WASM and the site from source. `ci / required` must pass before merging. A merge to `main` is deployed by the host rebuilding the image (from the `Dockerfile`, or `docker compose up -d --build`).
