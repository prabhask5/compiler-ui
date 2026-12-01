# Typed Python Compiler UI

A ChocoPy compiler in Rust (native x86-64 executables, and WebAssembly for the browser) and the SvelteKit playground built around it. `README.md` is for users; [`ARCHITECTURE.md`](ARCHITECTURE.md) explains every part in depth (read the section for what you change); `docs/development.md` has the commands. This file holds the rules.

## Layout

| Path | What |
|---|---|
| `typed-python-compiler/chocopy/` | The compiler: `core/frontend` (lexer, parser), `core/typecheck`, `core/codegen` (x86-64 emitter, object files, DWARF/CodeView, disassembly), `common/` (AST, object layout shared with the runtime), `main.rs` (CLI) |
| `typed-python-compiler/chocopy-stdlib/` | The runtime linked into executables: allocation, mark-and-sweep GC, built-ins, runtime errors |
| `wasm/` | `wasm-bindgen` wrapper over `chocopy` without its `native` feature |
| `scripts/build-wasm.sh` | Builds `wasm/` into `static/wasm/` (Docker, CI, `npm run wasm`); its output is never committed |
| `src/lib/compiler/` | Loading the WASM compiler and the TypeScript types of the AST |
| `src/lib/interpreter/` | The tree-walking interpreter the playground runs programs with |
| `src/lib/components/`, `src/routes/` | The UI (one page, state in `+page.svelte`) |
| `tests/compiler/` | The ChocoPy reference corpus (pa1–pa3) and `known-differences.toml` |
| `tests/test_compiler_corpus.py`, `tests/interpreter/`, `tests/image.test.sh` | The corpus against the native compiler, the corpus through the interpreter, the image |

## Rules

- **One compiler, two targets.** The browser runs the same Rust code as the CLI. Native-only code (object files, debug info, linking, `getopts`, `cc`, `gimli`, `object`, `rand`) stays behind the `native` feature; nothing else may need it, or the WASM build breaks.
- **The AST's JSON is an interface**: the reference corpus compares it, and `src/lib/compiler/types.ts` mirrors it. Change the Rust structs, the TypeScript types and the interpreter together.
- **The interpreter must behave like the native executable.** Every pa3 program runs through both and must agree (`tests/interpreter/corpus.test.ts`). Runtime errors are `RuntimeError`s whose message starts with the native category (`Invalid argument`, `Division by zero`, `Index out of bounds`, `Operation on None`) and end the program.
- **Corpus differences are listed with a reason** in `tests/compiler/known-differences.toml` (and `tests/interpreter/known-differences.txt`); never add one to make a test pass without explaining it, and remove one as soon as it matches.
- **Object layout constants** (`common/object.rs`) are shared by the code generator and the runtime; a change to either side changes both.
- **The GC depends on the code generator**: every call that can allocate must be followed by `emit_ref_map()`, and frames must keep `rbp` chained. A missing map is a crash in someone else's program.
- **Never commit build output**: `static/wasm/`, `wasm/pkg/`, `target/` are built (and ignored).
- `cargo fmt` and `clippy -D warnings` for Rust; Prettier, ESLint, svelte-check and knip for TypeScript and Svelte. The pre-push hook runs the quick ones.
- Update ARCHITECTURE.md in the same pull request as a change to how something works.

## Outside programs

- **wasm-bindgen**: the CLI must be exactly the crate's version in `wasm/Cargo.lock` (0.2.108); `scripts/build-wasm.sh` installs the matching one.
- **Linkers**: Apple clang needs `-arch x86_64`; GNU and LLVM linkers on Linux reject it. Windows links with MSVC's `link.exe`.
- **Browsers** compile WASM by streaming only when it is served as `application/wasm` (nginx's `mime.types` does).
- Rust stable (edition 2024 for the compiler, 2021 for `wasm/`), Node 22, SvelteKit 3 (options in `vite.config.ts`, `#lib` through `imports` in `package.json`), Vite 8, Svelte 5, CodeMirror 6, iced-x86 1.21.
