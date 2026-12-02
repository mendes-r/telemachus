import { expect, it } from "vitest";
import { findPosixShell } from "../../src/engine/shell-tool.js";

const exists =
  (...present: string[]) =>
  (path: string) =>
    present.includes(path);

it("on POSIX platforms uses /bin/sh when it exists, and reports none otherwise", () => {
  expect(findPosixShell("linux", {}, exists("/bin/sh"))).toBe("/bin/sh");
  expect(findPosixShell("darwin", {}, exists())).toBeUndefined();
});

it("on Windows finds Git Bash under Program Files", () => {
  const env = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)" };
  expect(findPosixShell("win32", env, exists("C:\\Program Files\\Git\\bin\\bash.exe"))).toBe(
    "C:\\Program Files\\Git\\bin\\bash.exe",
  );
  expect(findPosixShell("win32", env, exists("C:\\Program Files (x86)\\Git\\bin\\bash.exe"))).toBe(
    "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
  );
});

it("on Windows finds a per-user Git install", () => {
  const env = { LocalAppData: "C:\\Users\\me\\AppData\\Local" };
  expect(findPosixShell("win32", env, exists("C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe"))).toBe(
    "C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe",
  );
});

it("on Windows falls back to bash.exe on PATH, splitting on semicolons (PATH or Path)", () => {
  expect(findPosixShell("win32", { PATH: "C:\\a;C:\\tools" }, exists("C:\\tools\\bash.exe"))).toBe(
    "C:\\tools\\bash.exe",
  );
  expect(findPosixShell("win32", { Path: "C:\\a;C:\\tools" }, exists("C:\\tools\\bash.exe"))).toBe(
    "C:\\tools\\bash.exe",
  );
});

it("on Windows reports no shell when Git Bash is nowhere to be found", () => {
  const env = { ProgramFiles: "C:\\Program Files", PATH: "C:\\Windows\\System32" };
  expect(findPosixShell("win32", env, exists())).toBeUndefined();
  expect(findPosixShell("win32", {}, exists())).toBeUndefined();
});
