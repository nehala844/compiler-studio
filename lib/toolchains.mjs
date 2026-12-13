import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const windows = process.platform === 'win32';
const javaBin = findJavaBin();
const cc = process.env.CC || 'gcc';
const cxx = process.env.CXX || 'g++';
const javac = javaBin ? join(javaBin, executableName('javac')) : 'javac';
const java = javaBin ? join(javaBin, executableName('java')) : 'java';
const maxOutputBytes = 64 * 1024;
const compileTimeoutMs = 20_000;
const runTimeoutMs = 5_000;
const rejectedC17 = /^.*error: unrecognized command[- ]line option [‘'"]?-std=c17(?:[’'"\s;]|$)/im;

export const languages = ['c', 'cpp', 'java'];

function executableName(name) {
  return windows ? name + '.exe' : name;
}

function findJavaBin() {
  const candidates = [];
  if (process.env.JAVA_HOME) {
    candidates.push(join(process.env.JAVA_HOME, 'bin'), process.env.JAVA_HOME);
  }
  for (const folder of (process.env.PATH ?? '').split(delimiter)) {
    if (folder) candidates.push(folder.replace(/^"|"$/g, ''));
  }
  if (windows) {
    const programFiles = process.env.ProgramFiles ?? 'C:/Program Files';
    candidates.push(join(programFiles, 'Android', 'Android Studio', 'jbr', 'bin'));
  }

  return candidates.find((folder) =>
    existsSync(join(folder, executableName('javac'))) && existsSync(join(folder, executableName('java'))),
  );
}

function runCommand([command, ...args], { cwd, input = '', timeoutMs = 2500 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, windowsHide: true });
    const output = { stdout: [], stderr: [] };
    let outputBytes = 0;
    let failure = '';

    function stop(message) {
      if (failure) return;
      failure = message;
      child.kill('SIGKILL');
    }
    const timer = setTimeout(() => stop(`Process exceeded ${timeoutMs / 1000} seconds.`), timeoutMs);

    for (const stream of ['stdout', 'stderr']) {
      child[stream].on('data', (chunk) => {
        const remaining = maxOutputBytes - outputBytes;
        if (remaining > 0) {
          const retained = chunk.subarray(0, remaining);
          output[stream].push(retained);
          outputBytes += retained.length;
        }
        if (chunk.length > remaining) stop('Process exceeded the 64 KiB output limit.');
      });
    }
    child.on('error', (error) => {
      failure ||= error.code === 'ENOENT'
        ? `Could not find ${command}. See README.md for compiler setup.`
        : `Could not start ${command} (${error.code ?? error.message}).`;
    });
    child.on('close', (exitCode, signal) => {
      clearTimeout(timer);
      resolve({
        exitCode,
        stdout: Buffer.concat(output.stdout).toString('utf8'),
        stderr: Buffer.concat(output.stderr).toString('utf8'),
        message: failure || (signal ? `Process stopped by ${signal}.` : ''),
      });
    });
    // Some programs exit without reading all of their input.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

export async function checkToolchains() {
  const [c, cpp, javaCompiler, javaRuntime] = await Promise.all([
    runCommand([cc, '--version']),
    runCommand([cxx, '--version']),
    runCommand([javac, '-version']),
    runCommand([java, '-version']),
  ]);
  return {
    c: c.exitCode === 0,
    cpp: cpp.exitCode === 0,
    java: javaCompiler.exitCode === 0 && javaRuntime.exitCode === 0,
  };
}

function javaCommands(source, folder) {
  // Read the filename and entry class from the declarations, without matching comments or strings.
  const declarations = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, ' ');
  const classPattern = /\b(?:class|record|enum)\s+([A-Za-z_$][\w$]*)/g;
  const publicClass = declarations.match(/\bpublic\s+(?:(?:abstract|final|sealed)\s+)*(?:class|record|enum|interface)\s+([A-Za-z_$][\w$]*)/)?.[1];
  const firstClass = [...declarations.matchAll(classPattern)][0]?.[1];
  const mainOffset = declarations.search(/\bstatic\s+void\s+main\s*\(/);
  const beforeMain = declarations.slice(0, Math.max(mainOffset, 0));
  const entryClass = [...beforeMain.matchAll(classPattern)].at(-1)?.[1];
  const fileClass = publicClass ?? firstClass ?? 'Main';
  const packageName = declarations.match(/\bpackage\s+([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*;/)?.[1]?.replace(/\s/g, '');
  const file = fileClass + '.java';
  const mainClass = entryClass ?? fileClass;
  const qualifiedClass = packageName ? packageName + '.' + mainClass : mainClass;
  return {
    file,
    compile: [javac, '-encoding', 'UTF-8', '-d', folder, file],
    run: [java, '-Dfile.encoding=UTF-8', '-cp', folder, qualifiedClass],
  };
}

function nativeCommands(language, folder) {
  const isC = language === 'c';
  const file = isC ? 'main.c' : 'main.cpp';
  const executable = join(folder, windows ? 'program.exe' : 'program');
  return {
    file,
    compile: [isC ? cc : cxx, isC ? '-std=c17' : '-std=c++17', '-Wall', '-Wextra', file, '-o', executable],
    run: [executable],
  };
}

export async function runSource({ language, source, input }) {
  const folder = await mkdtemp(join(tmpdir(), 'compiler-studio-'));
  try {
    const plan = language === 'java' ? javaCommands(source, folder) : nativeCommands(language, folder);
    await writeFile(join(folder, plan.file), source, 'utf8');
    const compileOptions = { cwd: folder, timeoutMs: compileTimeoutMs };
    let build = await runCommand(plan.compile, compileOptions);
    // Older GCC releases may support C11 while rejecting the C17 flag.
    if (language === 'c' && build.exitCode !== 0 && !build.message && rejectedC17.test(build.stderr)) {
      const c11Command = plan.compile.map((argument) => argument === '-std=c17' ? '-std=c11' : argument);
      build = await runCommand(c11Command, compileOptions);
    }
    if (build.exitCode !== 0 || build.message) {
      return { ...build, ok: false, phase: 'compile', elapsedMs: null };
    }
    const start = performance.now();
    const result = await runCommand(plan.run, { cwd: folder, input, timeoutMs: runTimeoutMs });
    return {
      ...result,
      compileNotes: build.stderr,
      ok: result.exitCode === 0 && !result.message,
      phase: 'run',
      elapsedMs: Math.round(performance.now() - start),
    };
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
