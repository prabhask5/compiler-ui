# Typed Python Compiler UI: architecture

A compiler for **ChocoPy** (a statically typed subset of Python 3) written in Rust, and a browser playground built around it.

**Native compiler.** Parses, type checks and compiles programs to **x86-64 machine code**, writes object files with debug information, and links them against a runtime with a **mark-and-sweep garbage collector** into native executables for Linux, macOS and Windows.

**Playground.** The same compiler is built to WebAssembly and runs entirely in the browser:
- an editor, the typed AST as an interactive tree, and the generated assembly
- a step-through debugger driven by a TypeScript interpreter
- no server beyond static files

Two constraints shaped it. **One compiler, two targets:** the browser must show exactly what the native compiler does, so the WASM build is the same Rust code with the native-only parts switched off. And **no backend:** the whole playground is static files, so the compiler and the program's execution both happen in the browser.

## Contents

- [The system at a glance](#the-system-at-a-glance)
- [The compiler](#the-compiler)
  - [Lexer](#lexer)
  - [Parser](#parser)
  - [The AST and its JSON](#the-ast-and-its-json)
  - [Type checker](#type-checker)
  - [Code generator](#code-generator)
  - [Object files, debug information and linking](#object-files-debug-information-and-linking)
- [The runtime and garbage collector](#the-runtime-and-garbage-collector)
- [The WebAssembly build](#the-webassembly-build)
- [The playground](#the-playground)
  - [Loading the compiler](#loading-the-compiler)
  - [The interpreter](#the-interpreter)
  - [Step-through execution](#step-through-execution)
  - [Error commentary](#error-commentary)
  - [UI architecture](#ui-architecture)
- [Infrastructure and deployment](#infrastructure-and-deployment)
- [Testing and CI](#testing-and-ci)
- [Limits and future work](#limits-and-future-work)
- [Glossary](#glossary)

## The system at a glance

```
                         typed-python-compiler/chocopy  (one Rust crate)
            ┌──────────────────────────────────────────────────────────────────┐
 source ──▶ │ lexer ─▶ parser ─▶ AST ─▶ type checker ─▶ typed AST ─▶ code gen │
            └───────────────┬─────────────────────────────────┬────────────────┘
                            │ native feature                  │ wasm/ (wasm-bindgen)
                            ▼                                 ▼
          object file + DWARF / CodeView           chocopy_wasm.wasm  (static/wasm/)
                            │ cc                              │ fetched at run time
                            ▼                                 ▼
          executable linked with chocopy-stdlib   SvelteKit app (static, nginx)
          (runtime: allocation, GC, I/O)           ├─ editor (CodeMirror 6)
                                                   ├─ typed AST tree, assembly view (iced-x86)
                                                   └─ TypeScript interpreter + step debugger
```

**Tech stack:**
- **Compiler and runtime:** Rust 2024 edition, with `serde` for the AST, `object` for object files, `gimli` for DWARF, its own CodeView writer, `cc` for linking and `iced-x86` for disassembly.
- **Browser build:** `wasm-bindgen`.
- **Playground:** SvelteKit 3 with Svelte 5 runes (its options are in `vite.config.ts`; there is no `svelte.config.js`), built to static files by adapter-static, with CodeMirror 6 as the editor.
- **Serving:** nginx in Docker.

## The compiler

`typed-python-compiler/` is a Cargo workspace with two crates: `chocopy`, the compiler (library and binary), and `chocopy-stdlib`, the runtime linked into every executable. The CLI (`chocopy/src/main.rs`):

```
chocopy input.py --ast        # print the untyped AST as JSON
chocopy input.py --typed      # print the typed AST as JSON
chocopy input.py out          # compile and link an executable (-o: object file only; -s: static C runtime)
```

### Lexer

`core/frontend/lexer.rs` turns characters into tokens in two layers:

- **`TextReader`** attaches a row and column to every character, normalizes line breaks to `\n`, guarantees a final `\n`, and lets the lexer peek without consuming.
- **The tokenizer** produces Python's layout tokens as well as ordinary ones. It keeps a stack of indentation widths and emits `INDENT` when a line is deeper and one `DEDENT` per level when it is shallower. Blank and comment-only lines produce nothing, and a dedent to a width that was never on the stack is a `Badent` error token. Literals are checked here: an integer that doesn't parse as a 32-bit `i32` becomes `BadNumber`, and strings may contain only printable ASCII (`' '..='~'`) and the escapes `\\`, `\"`, `\n` and `\t`; anything else is `Unrecognized`.

The lexer is written as a straight-line loop that "yields" tokens, using a small hand-written **generator** (`frontend/generator.rs`). An `async` block is driven by a no-op waker, and each `sender.send(token).await` suspends it until the parser asks for the next token. This gives a pull-based token stream with no buffering and no explicit state machine, using only the standard library.

### Parser

`core/frontend/parser.rs` is a **hand-written recursive-descent parser** with one function per precedence level, as in ChocoPy's grammar:

| Level | Function | Operators |
|---|---|---|
| lowest | `parse_expr1` | `x if c else y` |
| | `or`, `and`, `not` | generated by the `parse_expr_unary!`/binary macros |
| | `parse_expr5` | comparisons `== != < <= > >= is` (non-associative) |
| | | `+ -`, then `* // %`, then unary `-` |
| | `parse_expr9` | member access `a.b`, indexing `a[i]`, calls `f(x)`, `a.m(x)` |
| highest | `parse_expr10` | literals, identifiers, `( … )`, list displays `[ … ]` |

Statements and declarations have their own functions:
- statements: `parse_if` (with `elif` chains), `parse_while`, `parse_for`, `parse_return`, `parse_assign_or_expr_stmt` (which handles chained `a = b = c`)
- declarations, in the order the language requires: `parse_class_def`, `parse_func_def`, `parse_var_def`, plus the `global` and `nonlocal` declarations inside functions

Every node records its start and end position, which is what lets the playground link source, AST and assembly.

**Errors and recovery.** A syntax error becomes a `CompilerError { syntax: true }` and the parser keeps going. It skips to the end of the line, or past the offending block, and resumes, so one run reports several independent errors. The recovery points differ from the course's reference parser, so on some malformed inputs it reports a different set of errors (see [Testing](#testing-and-ci)).

### The AST and its JSON

`common/node.rs` defines the AST as Rust structs and enums. Every node has a `NodeBase` (location, optional error message) and serializes with `serde` to the JSON format of the ChocoPy reference implementation: `{"kind": "BinaryExpr", "location": [startRow, startCol, endRow, endCol], …}`, with `inferredType` on expressions after type checking. Keeping the reference format means:
- the reference test corpus can be compared directly
- the browser app consumes exactly what `--ast` and `--typed` print, and its TypeScript types (`src/lib/compiler/types.ts`) mirror these structs

### Type checker

`core/typecheck/` assigns a type to every expression and reports every semantic error, in two passes.

1. **Declarations** (`class_env.rs`, `mod.rs`). It builds the **class environment**: the predefined `object`, `int`, `bool` and `str`, then user classes in order. Each class records its superclass, attributes and methods. The checks here:
   - a class can only extend a class defined before it, and never `int`, `bool` or `str`
   - attributes can't be redefined
   - a method must take `self` of its class first, and an override must have the same signature
   - names can't shadow classes
   - `global` and `nonlocal` must refer to a real global or enclosing variable

   Functions get local environments (`common/local_env.rs`) chained to their enclosing function, which is how nested functions see outer variables.
2. **Statements and expressions** (`analyze.rs`). Every node gets `analyze` in a bottom-up walk. Literals get their type. Operators apply their rules:
   - `+` on `int`, `str` or lists; on lists the result is the **join** of the element types, the least common ancestor in the class hierarchy
   - `==` only on `int`, `bool` and `str`; `is` only on objects
   - `[]` on `str` or lists; calls check arity and assignability of each argument; member access looks up attributes and methods through the superclass chain

   Assignability is ChocoPy's: subclass to superclass; `<None>` to any object type; `<Empty>` (the type of `[]`) to any list; and `[<None>]` to lists of objects.

Errors are attached to the node they concern, and analysis continues with `object` as the type, so one mistake doesn't cascade. Return checking (`always_return`) makes sure every path of a function that declares `int`, `bool` or `str` ends in a `return`. Error messages are written for people ("`a` is not a variable in this scope", rather than the reference's terse wording), while the kind and the location of each error match the reference.

### Code generator

`core/codegen/x64.rs` (about 2,500 lines) emits **x86-64 machine code bytes directly**. There's no assembler and no intermediate representation.

**Emitter.** An `Emitter` writes instruction bytes into a `Chunk` (one per function), with these supporting pieces:
- **Links:** symbolic references to other chunks or data (calls, prototype addresses, constant strings, reference maps). The object-file writer or the disassembler resolves them later.
- **`ForwardJumper` / `BackwardJumper`:** emit a jump with a placeholder displacement and patch it once the target is known (`if`/`else`, `while`, short-circuit `and`/`or`).
- **`StackTicket`:** an RAII guard that tracks how much the stack has grown inside an expression. It releases the space when dropped, keeps the stack 16-byte aligned at every call as the ABI requires, and knows which slots hold references at any point.
- **`Platform`:** the System V convention (Linux, macOS) or Microsoft x64 (Windows), which differ in argument registers and the 32-byte shadow space.

**Values:**
- `int` is a 32-bit integer; arithmetic checks for division by zero and calls `$div_zero`.
- `bool` is a byte.
- `str` and lists are heap objects. A `None` dereference anywhere calls `$none_op`, and an out-of-range index calls `$out_of_bound`.

**Object layout** (`common/object.rs`, shared with the runtime):

```
object:     [prototype*][gc mark][gc next][attribute 0][attribute 1]…
array:      [prototype*][gc mark][gc next][len][element 0][element 1]…
prototype:  [size:i32][type tag:i32][reference bitmap*][__init__*][method 1*]…
```

A **prototype** per class holds the object size (negative means "array of elements of this size"), a type tag (`Other`, `Int`, `Bool`, `Str`, `ValueList`, `ObjList`), a bitmap of which attributes are references, and the method table. Inherited methods occupy the same slots as in the superclass, so a method call is an indirect call through a fixed offset (dynamic dispatch). Constructors (`gen_ctor`) allocate through `$alloc_obj`, store the attribute defaults, then call `__init__`. `int()`, `bool()`, `str()` and `object()` are generated too (`gen_int`, `gen_bool`, `gen_str`, `gen_object_init`), as are the built-ins `len`, `print` and `input`, which call into the runtime.

**Reference maps for the GC.** After every call that can allocate, the emitter writes a `lea` whose RIP-relative operand points at a **reference map** for that call site (`emit_ref_map`). The map holds the minimum and maximum stack-slot index, then a bitmap of which slots hold object references at that moment. The runtime finds it from the return address alone, so no separate stack-map table is needed (see [the runtime](#the-runtime-and-garbage-collector)).

**Entry.** `gen_main` creates the global variables, initializes the runtime with an `InitParam` (the bottom stack frame, the globals section, its size and its reference bitmap), runs the top-level statements and exits with 0.

### Object files, debug information and linking

With the `native` feature (the default for the CLI), `codegen/mod.rs` turns the chunks into a relocatable object file with the `object` crate: ELF on Linux, Mach-O on macOS, COFF on Windows. Links become relocations.

- **Debug information:** **DWARF** through `gimli` (`dwarf.rs`, `gimli_writer.rs`) on Linux and macOS, and a hand-written **CodeView** writer (`codeview.rs`) for Windows PDBs. It covers line tables, procedures, variables with their types and locations, and class layouts, so a debugger can step through ChocoPy source and inspect variables.
- **Linking:** `cc` on Unix and MSVC's `link.exe` on Windows (found through `cc::windows_registry`), against the runtime static library. `-s` links the C runtime statically.

On Apple's clang the target is forced with `-arch x86_64`. That flag is passed only on macOS, because Linux toolchains reject it. A failed link is reported and the compiler exits non-zero.

## The runtime and garbage collector

`chocopy-stdlib` is a `staticlib` with C-ABI entry points named with a `$`, so they can't collide with program symbols:

| Symbol | Does |
|---|---|
| `$alloc_obj(prototype, len, rbp, rsp)` | allocates an object or array, collecting garbage first when over the threshold |
| `$print`, `$input`, `$len` | the built-ins (`input` can allocate, so it receives the frame pointers too) |
| `$init(InitParam*)` | records the stack bottom and the globals section |
| `$div_zero`, `$out_of_bound`, `$none_op`, invalid argument | print the error and exit with codes 2, 3, 4 and 1 |

**Allocation.** Memory is counted in 8-byte units. Each object is a boxed slice registered on a singly linked list through its `gc_next` header field. When the units in use reach the threshold (initially 1,024), a collection runs, and the new threshold is the larger of 1,024 and twice the live size after collection, which keeps collection cost amortized against allocation.

**Mark and sweep** (`gc.rs`):

1. **Stack roots.** Starting from the caller's `rbp` and `rsp`, walk the frames through the saved frame pointers up to the bottom frame recorded by `$init`. For each frame:
   - take the return address and read the 32-bit displacement of the `lea` the compiler placed there (`rip + 3`)
   - that locates the frame's reference map; mark from every slot whose bit is set
2. **Global roots:** mark from every global slot set in the globals bitmap.
3. **Mark:** follow references recursively, through attribute bitmaps for objects and through every element for object lists. A set mark bit stops cycles.
4. **Sweep:** walk the allocation list, free unmarked objects (dropping the boxed slice), clear the marks of survivors, and recompute the threshold.

This is a **precise** collector: it never mistakes an integer for a pointer, because every root comes from a compiler-written map. It needs no cooperation from the program beyond the frame-pointer discipline and the maps the code generator emits.

## The WebAssembly build

The `chocopy` crate puts everything native behind its `native` feature: `getopts`, `cc`, `object`, `gimli`, `rand`, the object-file writer, debug information and linking. The front end, the type checker and the x86-64 code generator compile anywhere.

`wasm/` is a thin `wasm-bindgen` crate over `chocopy` with `default-features = false`. It exports four string-in, JSON-out functions:

| Export | Returns |
|---|---|
| `parse(source)` | the untyped AST |
| `typecheck(source)` | the typed AST |
| `compile(source)` | `{untypedAst, typedAst, errors, hasErrors}` |
| `generate_assembly(source)` | functions with their instructions, bytes, offsets and source lines |

`generate_assembly` runs the real code generator, then disassembles the chunks with `iced-x86` (`codegen/asm_text.rs`) in Intel syntax. Link targets are resolved to names (calls show `$alloc_obj` or `Foo.bar`, not addresses), and each instruction is mapped back to its source line through the procedures' line tables. The browser's assembly view shows the exact bytes the native compiler would write.

`scripts/build-wasm.sh` builds it: `cargo build --target wasm32-unknown-unknown --release`, then `wasm-bindgen --target web` into `static/wasm/`. The wasm-bindgen CLI is installed at exactly the version of the `wasm-bindgen` crate in `wasm/Cargo.lock`, because the two must match. The output (about 500 KB, mostly the code generator and disassembler) is built in Docker and CI and is never committed.

## The playground

### Loading the compiler

`src/lib/compiler/wasm-loader.ts` loads the compiler at run time, not at build time:

1. Fetch `/wasm/chocopy_wasm.js` as text.
2. Import it from a Blob URL as an ES module.
3. Call its `default('/wasm/chocopy_wasm_bg.wasm')`, which streams and compiles the binary (nginx serves it as `application/wasm`, which streaming compilation requires).
4. Cache the module.

Vite never sees the generated glue, so it can't try to bundle or rewrite its WASM import. `compiler.ts` wraps the exports with types (`CompileResult`, `Program`) and null-safe error handling.

### The interpreter

Programs run in a **TypeScript tree-walking interpreter** (`src/lib/interpreter/`) over the typed AST, not as native code: the browser can't execute x86-64.

- **Values** (`values.ts`): tagged unions for `int`, `bool`, `str`, lists (with element type), objects (class name and attribute map) and `None`. Default values follow the language.
- **Environment** (`environment.ts`): a stack of frames with the globals at the bottom. `global x` and `nonlocal x` redirect reads and writes to the global frame or the nearest enclosing frame that defines `x`. Nested functions find outer variables by walking the frame chain.
- **Classes:** registered from their definitions before execution. Attributes and methods are inherited, then overridden. Method calls resolve up the hierarchy. Instantiation sets attribute defaults and calls `__init__`. `object.__init__` is the no-op every class inherits, so `42.__init__()` is valid, as in ChocoPy.
- **Semantics match the native compiler.**
  - Integer `//` and `%` floor, as in Python: `-7 // 2` is `-4`, and `%` takes the divisor's sign.
  - `print(None)` is an error. `int()`, `bool()`, `str()` and `object()` construct defaults.
  - Every runtime error is a `RuntimeError` whose message starts with the native runtime's category (`Invalid argument`, `Division by zero`, `Index out of bounds`, `Operation on None`) followed by a detail for the reader. It ends the program, as a native program exits.

  The whole pa3 corpus runs identically under both (see [Testing](#testing-and-ci)).
- **Safety:** a step counter stops runaway programs after 1,000,000 operations, and every error carries its source location for highlighting.
- **I/O** goes through an `IOHandler` (`onOutput`, `onInput`, `onError`). `input()` awaits a promise the console resolves when the user submits a line, which is why the interpreter is `async` throughout.

### Step-through execution

`interpret()` takes optional `StepModeOptions` and `CallTrackingOptions`.

- **Pausing:** in step mode, `stmtStep()` runs at every statement boundary. It snapshots the visible variables and emits a `StepEvent`: the node kind, location, variables, call depth and current function. Then it waits on a promise the UI resolves (Step), rejects with `StopExecution` (Stop) or resolves on a timer (auto-play at 0.5×–4×).
- **Call tracking:** `callFuncDef()` reports `CallEvent`s and `ReturnEvent`s, which build the animated recursion tree, with arguments and return values, in both normal and step runs.
- **Cost:** without the options, the hooks return at once.

### Error commentary

`src/lib/utils/error-commentary.ts` pairs each compiler error with an explanation and a suggested fix. It matches the message against a catalog of error shapes, most specific first ("argument type mismatch" before "not a function"). Unknown shapes fall back to the raw message.

### UI architecture

- **State:** all of it lives in `+page.svelte` with Svelte 5 runes (`$state`, `$derived`, `$effect`). It's one page, so no store library is needed.
- **Components:**

  ```
  +page.svelte
  ├── Toolbar        examples, compile / run / step
  ├── Editor         CodeMirror 6; highlight and execution-cursor fields
  ├── Divider        resizable split
  ├── OutputPanel
  │   ├── ASTTree → ASTNode    collapsible typed tree, type badges, type-propagation replay
  │   ├── AssemblyPanel        disassembly with source annotations
  │   ├── DocsPanel
  │   ├── StepControls, VariablesPanel (change tracking), RecursionTree
  │   └── Console
  └── ErrorPanel     errors with commentary
  ```
- **Bidirectional highlighting:** every source range, AST node and instruction shares source locations, so clicking one highlights the matching ranges in the others. During stepping, one green cursor moves through all three.
- **Type propagation:** `collectTypedNodesBottomUp` orders typed nodes leaves-first, and the tree replays inference by revealing their types in that order.
- **Sharing:** the program is compressed with LZ-string into the URL hash. Opening the link compiles and runs it.
- **Design:** CSS custom properties with dark surfaces, one indigo accent, color-coded node kinds and frosted-glass overlays. Animation uses only `transform` and `opacity`, with 150/200/300/400 ms durations and a deceleration curve. `prefers-reduced-motion` is respected, and tabular numbers keep changing values from jumping.
- **Layout:** desktop gets side-by-side panels with a draggable divider; under 768 px, a stacked layout with a bottom tab bar.

## Infrastructure and deployment

The image (`Dockerfile`) is built in three stages:

1. **`wasm`** (`rust:1-bookworm`): runs `scripts/build-wasm.sh` against the compiler sources.
2. **`build`** (`node:22`): `npm ci`, copies the WASM in, then `vite build` with adapter-static into `build/`.
3. **runtime** (`nginx:1.27-alpine`): the static files and `nginx.conf`, with a `HEALTHCHECK` on `/healthz`.

`nginx.conf`:
- `/_app/immutable/` (content-hashed) is cached for a year as `immutable`.
- Everything else, including the WASM compiler, is `no-cache`, so a deploy is picked up at once.
- Unknown paths fall back to `index.html` for client-side routes.
- gzip covers JavaScript, CSS, JSON, SVG and WASM.

There's no server-side code and no state. Any container host can run it, from the `Dockerfile` (port 80 in the container) or from `docker-compose.yml` (published on 8080), with a reverse proxy in front for TLS. A merge to `main` is deployed by the host rebuilding the image.

## Testing and CI

| Suite | Where | Proves |
|---|---|---|
| Parser corpus | `tests/test_compiler_corpus.py` (pa1) | `--ast` equals the reference AST for 34 programs, errors included (by node and location; messages by presence) |
| Type checker corpus | same (pa2) | `--typed` equals the reference typed AST for 78 programs |
| Code generation corpus | same (pa3) | 105 programs compile, link and run natively, printing exactly the expected output for the given standard input. The expectations come from `#!` / `#<->#` blocks in the sources (several cases per file), else the `.s.result` files |
| Interpreter corpus | `tests/interpreter/corpus.test.ts` (Vitest) | the same 105 programs run through the playground's interpreter from the compiler's typed AST, with the same inputs and outputs. Runtime errors count as equal when the output before them matches and the message starts with the native one |
| Unit tests | `cargo test` | lexer details, the generator, node serialization |
| Image | `tests/image.test.sh` | the image builds from source (WASM included), serves the shell, client routes, the compiler as `application/wasm` with a WebAssembly header, and the cache headers |
| Static | CI | Prettier, ESLint, svelte-check, knip; rustfmt and clippy with warnings as errors |

`tests/compiler/known-differences.toml` lists the 9 corpus cases where this compiler deliberately or structurally differs from the reference, each with its reason:
- pa1: different syntax-error recovery
- pa2: errors located at the start of an expression rather than at its operator

A listed case that starts matching fails the test, so the list can't go stale.

**What the corpus found when it was first wired up:**
- **Native:** executables couldn't be built at all, because of an undeclared `-s` option, a macOS-only linker flag used on Linux, and link failures that exited 0.
- **Interpreter:** negative integer division and modulo gave wrong answers; `object()` and `__init__` on built-in values were missing; `print(None)` printed instead of failing; built-in errors let the program continue.

CI is the shared pipeline of [prabhask5/standards](https://github.com/prabhask5/standards), configured in `tests/ci.toml`:
- `web-static` and `rust`
- `compiler-corpus` and `interpreter-corpus`, each building the native compiler
- `web-build`, which builds the WASM and the site
- `image`

`ci / required` must pass to merge. The pre-push hook runs Prettier, ESLint and rustfmt.

## Limits and future work

- The native backend targets x86-64 only. On Apple Silicon, executables run under Rosetta.
- The playground interprets the typed AST; it can't run the generated machine code. Doing so would need an x86-64 emulator in WebAssembly.
- The garbage collector is stop-the-world and non-moving, with recursive marking; very deep object graphs use native stack.
- Integers are 32-bit, as ChocoPy specifies. The interpreter uses JavaScript numbers and doesn't emulate overflow.

## Glossary

- **ChocoPy:** a statically typed subset of Python 3 designed for teaching compilers (UC Berkeley CS 164); this project calls it Typed Python.
- **Join:** the least common ancestor of two classes; the type of a list mixing them.
- **Prototype:** the per-class record of size, type tag, reference bitmap and method table that every object points to.
- **Reference map:** the compiler-written bitmap, per call site, of which stack slots hold object references; how the GC finds roots precisely.
- **Chunk / link:** a function's machine code, and a symbolic reference from it that the object writer or disassembler resolves.
- **pa1 / pa2 / pa3:** the reference corpus's parser, type checker and code generation test sets.
