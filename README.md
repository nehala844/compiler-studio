# compiler studio

compiler studio is a local compiler lab for C, C++ and Java. Run a program with optional standard input and follow its six compiler stages.

![compiler studio showing a C program, its token table, and the output Area: 42](docs/screenshot.png)

## Run locally

Clone this repository or extract its source ZIP. Open a terminal in the project folder and run the start script.

```sh
npm start
```

On Windows, you can also double-click **Start Compiler Studio.cmd**. Keep the terminal open while using [the local workbench](http://127.0.0.1:4737). Set `COMPILER_STUDIO_PORT` before starting if you need a different port.

## Requirements

| Feature | Requirement |
| --- | --- |
| Open the workbench and inspect source | Node.js 20 or newer |
| Compile C and C++ | `gcc` and `g++` on PATH. C uses C17 and retries with C11 if an older GCC rejects the C17 flag. C++ uses C++17. Set `CC` or `CXX` to use a different GCC-compatible compiler. |
| Compile Java | A JDK with `javac` and `java` on PATH or configured through `JAVA_HOME`. Windows can also use the JDK in a default Android Studio installation. |

The status at the top of the lab shows which compilers need setup. There are no npm packages to install.

## Use the workbench

1. Choose a language and edit its starter program. The browser keeps a separate draft for each language.
2. Enter any data the program should read under **Standard input**.
3. Select **Run program**, or press **Ctrl+Enter** (**⌘+Enter** on macOS). The console shows the result and the stage tabs fill in.
4. Select a stage in the compiler pane to view its output. You can move between stage tabs with the arrow keys.

## Code walkthrough

Start with `runProgram()` in [workbench.js](public/workbench.js). It reads the language, source, and input from the page. It sends the same source to two routes in [server.mjs](server.mjs).

| Route | What happens |
| --- | --- |
| `/api/execute` | [toolchains.mjs](lib/toolchains.mjs) writes a temporary source file, runs the installed compiler, and returns the program's output and exit code. |
| `/api/inspect` | [inspect.mjs](lib/inspect.mjs) runs the six teaching stages and returns each stage's result. |

[editor.js](public/editor.js) handles the code editor. [stages.js](public/stages.js) displays the inspection results. The page and layout are in [index.html](public/index.html) and [studio.css](public/studio.css).

### Walk through the C starter

1. **Lexical analysis.** The lexer reads `int`, `area`, and `=` as separate tokens.
2. **Syntax analysis.** The parser builds a declaration node for `int area = width * height`.
3. **Semantic analysis.** The symbol table records the types of `width`, `height`, and `area`.
4. **Intermediate code.** A temporary value breaks the declaration into `t1 = width * height` and `area = t1`.
5. **Optimization.** The constants `6` and `7` let the optimizer fold the multiplication to `42`.
6. **Target code.** The emitter prints an illustrative register instruction for the optimized program.

Each stage has a module in [lib/inspection](lib/inspection). The inspector adapts the supplied CodePhase project's teaching engine and covers a subset of each language around `main`. GCC, G++, or the Java JDK handle native compilation and execution.

The server listens on loopback and runs programs under your local account. Use trusted source code and keep this workbench on your own machine.
