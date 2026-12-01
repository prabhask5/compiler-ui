# Typed Python Compiler UI

Try it here: **[compiler.prabhas.io](https://compiler.prabhas.io)**

A browser-based playground for Typed Python ([ChocoPy](https://chocopy.org/)). The full Rust compiler runs as WebAssembly — write, compile, and run Typed Python programs entirely in the browser with no server required.

For compiler internals (lexer, parser, type checker, code generator), see [typed-python-compiler](https://github.com/prabhask5/compiler-ui/tree/main/typed-python-compiler).

## Features

- **Full Parsing + Type Checking via WebAssembly** — The Rust compiler runs client-side as a WASM binary
- **x86-64 Assembly View** — Syntax-colored disassembly with source line annotations and bidirectional highlighting between source, AST, and assembly
- **Interactive Typed AST Visualization** — Color-coded tree view with collapsible nodes and inferred type badges on every expression
- **Type Propagation Visualization** — Animated replay of bottom-up type inference across the AST, showing how literal types flow upward through expressions
- **Bidirectional Highlighting** — Click any source line, AST node, or assembly instruction to highlight corresponding regions across all panels
- **Step-Through Execution** — Statement-by-statement debugger with synchronized green execution cursor across editor, AST, and assembly panels; live variables panel with change tracking; auto-play with adjustable speed (0.5x–4x)
- **Recursion Tree Visualization** — Animated call tree during step-through execution showing recursive call structure with arguments and return values propagating in real time
- **Human-Readable Error Commentary** — Compiler errors include explanations that describe what went wrong and suggest fixes
- **TypeScript Tree-Walking Interpreter** — Run programs in-browser with runtime error detection and source location tracking
- **URL Sharing** — Share programs via LZ-string compressed URL hash; recipients see code, compilation result, and output automatically
- **Responsive Split-Panel Layout** — Desktop side-by-side panels with draggable divider; mobile stacked layout with tab switching
- **13 Curated Examples** — Demonstrating recursion, classes, inheritance, closures, lists, and more

## How It Works

The Rust compiler is compiled to WebAssembly with `wasm-bindgen` (`scripts/build-wasm.sh`). It handles parsing, type checking, and x86-64 code generation entirely in the browser. The typed AST is rendered as an interactive tree, and the generated machine code is disassembled with `iced-x86` for the assembly view. A TypeScript tree-walking interpreter executes the typed AST directly — no server required.

```
Source Code → WASM Module → Typed AST JSON → TypeScript Interpreter → Console Output
                  ↓                ↓
             x86-64 Code      AST Tree UI
                  ↓
           Assembly View
```

## Tech Stack

- **Frontend**: SvelteKit 3, Svelte 5, TypeScript
- **Compiler**: Rust → WebAssembly via `wasm-bindgen`; the same compiler also builds native x86-64 executables (`typed-python-compiler/`)
- **Editor**: CodeMirror 6 with Python syntax highlighting
- **Styling**: Custom "Clarity" design system (CSS custom properties)
- **Deployment**: Static site via `@sveltejs/adapter-static`, served by nginx in a container (`Dockerfile`)

## Running it

```sh
docker build -t compiler-ui . && docker run --rm -p 8080:80 compiler-ui   # http://localhost:8080
```

The image builds the compiler to WebAssembly from source, so the Rust toolchain isn't needed on your machine for this. Developing it locally (with live reload, the tests, rebuilding the WASM) is covered in [docs/development.md](docs/development.md).

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Cmd/Ctrl + Enter` | Compile |
| `Cmd/Ctrl + Shift + Enter` | Compile + Run |
| `Cmd/Ctrl + 1/2/3/4` | Switch output tabs (AST / ASM / Run / Docs) |
| `F10` | Step forward (or start stepping) |
| `Escape` | Stop step-through execution |

## How it works, in depth

[ARCHITECTURE.md](ARCHITECTURE.md) explains every part: the lexer, parser, type checker, x86-64 code generator, object files and debug information, the runtime and its garbage collector, the WebAssembly build, the interpreter and debugger, deployment and the test suites.

## Acknowledgments

- **ChocoPy**: Rohan Padhye, Koushik Sen, Paul Hilfinger — UC Berkeley CS 164
- Test suite under BSD 2-Clause License (Regents of University of California, 2017-2018)

## License

[MIT](LICENSE). The reference test programs in `tests/compiler/` come with their own license (`tests/compiler/LICENSE`).
