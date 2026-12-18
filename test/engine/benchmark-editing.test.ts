import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { parse } from "yaml";
import { BENCHMARK, benchmarkWorkspace, commit, git, WRITER, measureOne } from "../support/benchmark-fixture.js";

let open: Awaited<ReturnType<typeof benchmarkWorkspace>> | undefined;
const workspace = async (...args: Parameters<typeof benchmarkWorkspace>) => (open = await benchmarkWorkspace(...args));
afterEach(async () => {
  await open?.engine.idle();
  await open?.engine.close();
  open?.ws.cleanup();
  open = undefined;
});

const read = (dir: string, path: string) => readFileSync(join(dir, ".telemachus/benchmarks", path), "utf8");

const ANSWER_GRADER = { type: "command" as const, run: 'test "$(cat answer.txt)" = 7' };

it("makes a Benchmark Case from a Run's base commit and Run Inputs, for the Designer to give a Grader and commit", async () => {
  const { ws, engine, side } = await workspace();
  const started = await engine.startRun("writer", { text: "7" });
  await started.done;
  const head = git(ws.dir, "rev-parse", "HEAD");

  const made = await engine.addBenchmarkCaseFromRun("answers", started.id);

  expect(made).toMatchObject({ commit: head, inputs: { text: "7" }, problems: ["it has no Grader yet"] });
  expect(made.id).toBe(`run-${started.id.slice(0, 8)}`);
  expect(parse(read(ws.dir, `answers/cases/${made.id}.yaml`))).toEqual({ commit: head, inputs: { text: "7" } });
  // Telemachus never commits: the Case is left for the Designer.
  expect(git(ws.dir, "rev-parse", "HEAD")).toBe(head);
  expect((await engine.benchmarks())[0]!.uncommitted).toEqual([`.telemachus/benchmarks/answers/cases/${made.id}.yaml`]);

  commit(ws, {}, "case without a Grader");
  const request = { benchmark: "answers", setup: await side(), k: 1 };
  await expect(measureOne(engine, request)).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringContaining(`cases/${made.id}.yaml: it has no Grader yet`),
  });

  await engine.saveBenchmarkCase("answers", made.id, { commit: head, inputs: { text: "7" }, grader: ANSWER_GRADER });
  commit(ws, {}, "give it a Grader");
  const run = await (await measureOne(engine, request)).done;
  expect(run.status).toBe("finished");
  expect(run.trials.filter((t) => t.case === made.id).map((t) => t.grade)).toEqual([1]);
});

it("writes a Benchmark and its Cases as plain YAML and reads back what was written", async () => {
  // A Workflow has to declare every Run Input of the Benchmark it is compared on.
  const writer = WRITER.replace("steps:", "  - { name: note, type: string, required: false }\nsteps:");
  const { ws, engine, base, side } = await workspace({ workflows: { writer } });

  const created = await engine.createBenchmark({
    name: "Parser fixes",
    inputs: [
      { name: "text", type: "string" },
      { name: "note", type: "string", required: false },
    ],
  });
  expect(created).toMatchObject({ id: "parser-fixes", name: "Parser fixes", cases: [] });
  expect(parse(read(ws.dir, "parser-fixes/benchmark.yaml"))).toEqual({
    name: "Parser fixes",
    inputs: [
      { name: "text", type: "string" },
      { name: "note", type: "string", required: false },
    ],
  });

  const grader = { type: "command" as const, setup: "true", run: "sh check.sh\necho done", timeoutSeconds: 30 };
  const added = await engine.addBenchmarkCase("parser-fixes", {
    id: "quoting",
    commit: "HEAD",
    inputs: { text: "7" },
    grader,
    reference: { patch: "--- a/x\n+++ b/x" },
  });
  const head = git(ws.dir, "rev-parse", "HEAD");
  // HEAD is pinned to the commit it names, and a patch ends its last line, or git would not apply it.
  const written = { commit: head, inputs: { text: "7" }, grader, reference: { patch: "--- a/x\n+++ b/x\n" } };
  expect(parse(read(ws.dir, "parser-fixes/cases/quoting.yaml"))).toEqual(written);
  expect(added).toEqual({ id: "quoting", ...written, hidden: [], startingFiles: [], problems: [] });

  ws.write({ ".telemachus/benchmarks/parser-fixes/cases/quoting/check/x.sh": "exit 0\n" });
  expect((await engine.benchmark("parser-fixes")).cases).toEqual([{ ...added, hidden: ["check/x.sh"] }]);

  // The default timeout and empty inputs stay out of the file.
  await engine.saveBenchmarkCase("parser-fixes", "quoting", {
    commit: base.slice(0, 10),
    inputs: { text: "8" },
    grader: { type: "command", run: "true", timeoutSeconds: 600 },
    reference: { commit: "HEAD" },
  });
  expect(parse(read(ws.dir, "parser-fixes/cases/quoting.yaml"))).toEqual({
    commit: base,
    inputs: { text: "8" },
    grader: { type: "command", run: "true" },
    reference: { commit: head },
  });

  // What is committed is what a Benchmark Run reads. Its Grader has to fail on the untouched Case commit.
  await engine.saveBenchmarkCase("parser-fixes", "quoting", {
    commit: base,
    inputs: { text: "8" },
    grader: { type: "command", run: "test -f answer.txt" },
  });
  commit(ws, {}, "benchmark");
  const request = { benchmark: "parser-fixes", setup: await side(), k: 1 };
  const run = await (await measureOne(engine, request)).done;
  expect(run.trials.map((t) => t.grade)).toEqual([1]);

  await engine.deleteBenchmarkCase("parser-fixes", "quoting");
  expect((await engine.benchmark("parser-fixes")).cases).toEqual([]);
  expect(existsSync(join(ws.dir, ".telemachus/benchmarks/parser-fixes/cases/quoting"))).toBe(false);
  expect(existsSync(join(ws.dir, ".telemachus/benchmarks/parser-fixes/cases/quoting.yaml"))).toBe(false);
});

it("deletes a Benchmark with its Cases, and says plainly when none is there", async () => {
  const { ws, engine, base } = await workspace();
  await engine.createBenchmark({ name: "Parser fixes", inputs: [{ name: "text", type: "string", required: true }] });
  await engine.addBenchmarkCase("parser-fixes", { id: "quoting", commit: base, inputs: { text: "8" } });
  await engine.deleteBenchmark("parser-fixes");
  expect(existsSync(join(ws.dir, ".telemachus/benchmarks/parser-fixes"))).toBe(false);
  expect((await engine.benchmarks()).map((b) => b.id)).toEqual(["answers"]);
  await expect(engine.deleteBenchmark("parser-fixes")).rejects.toMatchObject({ code: "unknown-benchmark" });
});

it("refuses what a Benchmark Run would not take, and writes nothing", async () => {
  const { ws, engine, base } = await workspace();
  const good = { commit: base, inputs: { text: "1" } };

  await expect(engine.addBenchmarkCase("answers", { id: "forty-two", ...good })).rejects.toMatchObject({
    code: "benchmark-case-exists",
  });
  await expect(engine.addBenchmarkCase("answers", { id: "../out", ...good })).rejects.toMatchObject({
    code: "invalid-benchmark",
  });
  await expect(
    engine.addBenchmarkCase("answers", { id: "a", commit: "no-such-branch", inputs: { text: "1" } }),
  ).rejects.toMatchObject({ problems: ['there is no commit "no-such-branch" in this Workspace'] });
  await expect(
    engine.addBenchmarkCase("answers", { id: "a", commit: base, inputs: { other: "1" } }),
  ).rejects.toMatchObject({
    problems: ['Input "text" is required', 'Input "other" is not declared by the Benchmark'],
  });
  await expect(
    engine.addBenchmarkCase("answers", { id: "a", ...good, grader: { type: "command", run: "" } }),
  ).rejects.toMatchObject({ code: "invalid-benchmark" });
  await expect(engine.saveBenchmarkCase("answers", "a", good)).rejects.toMatchObject({
    code: "unknown-benchmark-case",
  });
  await expect(engine.benchmark("../x")).rejects.toMatchObject({ code: "unknown-benchmark" });
  await expect(engine.createBenchmark({ name: " " })).rejects.toMatchObject({ code: "invalid-benchmark" });
  await expect(
    engine.createBenchmark({
      name: "Twice",
      inputs: [
        { name: "a", type: "string" },
        { name: "a", type: "number" },
      ],
    }),
  ).rejects.toMatchObject({ problems: ['Run Input "a" is declared twice'] });
  expect(git(ws.dir, "status", "--porcelain")).toBe("");

  // A second Benchmark of the same name gets a folder of its own.
  expect((await engine.createBenchmark({ name: "Answers" })).id).toBe("answers-2");
});

it("says what is wrong with a hand-written Case instead of leaving it out", async () => {
  const { ws, engine } = await workspace();
  ws.write({
    ".telemachus/benchmarks/answers/cases/broken.yaml": "commit: main\ngrader: [\n",
    ".telemachus/benchmarks/answers/cases/stale.yaml": `commit: "0000000000000000000000000000000000000000"\n`,
  });

  const { cases } = await engine.benchmark("answers");

  expect(cases.map((c) => c.id)).toEqual(["broken", "forty-two", "stale"]);
  expect(cases[0]).toMatchObject({ unreadable: true, problems: [expect.stringContaining("not valid YAML")] });
  expect(cases[1]!.problems).toEqual([]);
  expect(cases[2]!.problems).toEqual([
    'there is no commit "0000000000000000000000000000000000000000" in this Workspace',
    'Input "text" is required',
    "it has no Grader yet",
  ]);
});

it("makes no Benchmark Case from a Trial, an unknown Run, or one whose Run Inputs the Benchmark does not take", async () => {
  const { engine, side } = await workspace();
  const request = { benchmark: "answers", setup: await side(), k: 1 };
  const benchmarkRun = await (await measureOne(engine, request)).done;

  await expect(engine.addBenchmarkCaseFromRun("answers", benchmarkRun.trials[0]!.runId!)).rejects.toMatchObject({
    code: "run-is-trial",
  });
  await expect(engine.addBenchmarkCaseFromRun("answers", "none")).rejects.toMatchObject({ code: "unknown-run" });

  const run = await engine.startRun("writer", { text: "7" });
  await run.done;
  const other = await engine.createBenchmark({ name: "Other", inputs: [{ name: "issue", type: "string" }] });
  await expect(engine.addBenchmarkCaseFromRun(other.id, run.id)).rejects.toMatchObject({
    code: "invalid-benchmark",
    problems: ['Input "issue" is required', 'Input "text" is not declared by the Benchmark'],
  });

  // The same Run can be made a Case twice over.
  const first = await engine.addBenchmarkCaseFromRun("answers", run.id);
  expect((await engine.addBenchmarkCaseFromRun("answers", run.id)).id).toBe(`${first.id}-2`);
});

const base64 = (text: string) => Buffer.from(text).toString("base64");

it("writes, replaces and removes a Case's Starting Files as it saves the Case, committing nothing", async () => {
  const { ws, engine } = await workspace();
  const head = git(ws.dir, "rev-parse", "HEAD");
  const files = "answers/cases/portable.start";

  const added = await engine.addBenchmarkCase("answers", {
    id: "portable",
    inputs: { text: "7" },
    grader: ANSWER_GRADER,
    startingFileChanges: {
      write: [
        { path: "notes.txt", content: base64("notes\n") },
        { path: "src/a.js", content: base64("a\n") },
      ],
    },
  });

  expect(added).toMatchObject({ startingFiles: ["notes.txt", "src/a.js"], problems: [] });
  expect(added.commit).toBeUndefined();
  expect(read(ws.dir, `${files}/src/a.js`)).toBe("a\n");
  expect(parse(read(ws.dir, "answers/cases/portable.yaml"))).toEqual({ inputs: { text: "7" }, grader: ANSWER_GRADER });

  const saved = await engine.saveBenchmarkCase("answers", "portable", {
    inputs: { text: "7" },
    grader: ANSWER_GRADER,
    // A folder can take the place of a file that is removed, and the other way round.
    startingFileChanges: {
      remove: ["src/a.js", "notes.txt"],
      write: [
        { path: "src", content: base64("now a file\n") },
        { path: "notes.txt/inner.md", content: base64("now a folder\n") },
      ],
    },
  });
  expect(saved.startingFiles).toEqual(["notes.txt/inner.md", "src"]);

  // A Case that starts from a commit instead keeps none of them.
  const moved = await engine.saveBenchmarkCase("answers", "portable", {
    commit: "HEAD",
    inputs: { text: "7" },
    grader: ANSWER_GRADER,
    startingFileChanges: { remove: saved.startingFiles },
  });
  expect(moved).toMatchObject({ commit: head, startingFiles: [], problems: [] });
  expect(existsSync(join(ws.dir, ".telemachus/benchmarks", files))).toBe(false);
  expect(git(ws.dir, "rev-parse", "HEAD")).toBe(head);
});

it("keeps what is written and removed inside the Case's Starting Files folder, and changes nothing otherwise", async () => {
  const { ws, engine } = await workspace();
  const root = join(ws.dir, ".telemachus/benchmarks/answers");
  const given = { inputs: { text: "7" }, grader: ANSWER_GRADER };
  const save = (write: string[], remove: string[] = []) =>
    engine.saveBenchmarkCase("answers", "portable", {
      ...given,
      startingFileChanges: { write: write.map((path) => ({ path, content: base64("x") })), remove },
    });
  await engine.addBenchmarkCase("answers", {
    id: "portable",
    ...given,
    startingFileChanges: { write: [{ path: "keep.txt", content: base64("kept") }] },
  });
  const outside = join(ws.dir, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "mine.txt"), "mine");
  symlinkSync(outside, join(root, "cases/portable.start/linked"));
  symlinkSync(join(outside, "mine.txt"), join(root, "cases/portable.start/link.txt"));

  for (const path of [
    "../escaped.txt",
    "a/../../escaped.txt",
    "/tmp/escaped.txt",
    "C:/escaped.txt",
    "a\\b",
    "a//b",
    "./a",
    "",
    ".git/config",
    "sub/.GIT/hooks",
    "linked/new.txt",
    "keep.txt/under",
  ])
    await expect(save(["ok.txt", path]), path).rejects.toMatchObject({ code: "invalid-benchmark" });
  await expect(save(["ok.txt"], ["../cases/portable.yaml"])).rejects.toMatchObject({ code: "invalid-benchmark" });
  await expect(save([], ["linked/mine.txt"])).rejects.toMatchObject({ code: "invalid-benchmark" });
  expect(existsSync(join(root, "cases/portable.start/ok.txt"))).toBe(false);

  // Writing where a link is replaces the link, not what it points to.
  await save(["link.txt"]);
  expect(readFileSync(join(outside, "mine.txt"), "utf8")).toBe("mine");
  expect(read(ws.dir, "answers/cases/portable.start/link.txt")).toBe("x");
  // Removing a link leaves what it points to, and a removed one is no longer in the way.
  expect((await save(["linked/new.txt"], ["linked"])).startingFiles).toEqual([
    "keep.txt",
    "link.txt",
    "linked/new.txt",
  ]);
  expect(readdirSync(outside)).toEqual(["mine.txt"]);
});

it("copies the files a Run started from into a portable Case, after saying how many and how large", async () => {
  const notes = "one\ntwo\n";
  const { ws, engine, side } = await workspace({ files: { "docs/notes.txt": notes } });
  const script = join(ws.dir, "tool.sh");
  writeFileSync(script, "echo hi\n");
  chmodSync(script, 0o755);
  symlinkSync("docs", join(ws.dir, "shortcut"));
  commit(ws, {}, "a script and a link");
  const tracked = git(ws.dir, "ls-files").split("\n");
  const carried = tracked.filter((path) => !path.startsWith(".telemachus/benchmarks/"));
  const started = await engine.startRun("writer", { text: "7" });
  await started.done;
  // What the Run started from is copied, not what the Workspace holds now.
  commit(ws, { "docs/notes.txt": "changed since\n", "later.txt": "later\n" }, "after the Run");

  expect(await engine.startingFilesFromRun(started.id)).toEqual({
    files: carried.length,
    // hello\n, the Workflow file, the notes, the script and the link's target.
    bytes: 6 + Buffer.byteLength(WRITER) + Buffer.byteLength(notes) + 8 + 4,
  });
  expect(git(ws.dir, "status", "--porcelain")).toBe("");

  const made = await engine.addBenchmarkCaseFromRun("answers", started.id, { startingFiles: true });

  expect(made).toMatchObject({ inputs: { text: "7" }, problems: ["it has no Grader yet"] });
  expect(made.commit).toBeUndefined();
  expect(made.startingFiles).toEqual(carried.sort());
  const copy = join(ws.dir, `.telemachus/benchmarks/answers/cases/${made.id}.start`);
  expect(readFileSync(join(copy, "docs/notes.txt"), "utf8")).toBe(notes);
  expect(statSync(join(copy, "tool.sh")).mode & 0o111).not.toBe(0);
  expect(readlinkSync(join(copy, "shortcut"))).toBe("docs");
  expect(parse(read(ws.dir, `answers/cases/${made.id}.yaml`))).toEqual({ inputs: { text: "7" } });

  // Saving the Case again leaves its Starting Files as they are, and the Benchmark runs on them once committed.
  await engine.saveBenchmarkCase("answers", made.id, { inputs: { text: "7" }, grader: ANSWER_GRADER });
  commit(ws, {}, "portable case");
  const request = { benchmark: "answers", setup: await side(), k: 1 };
  const run = await (await measureOne(engine, request)).done;
  expect(run.trials.filter((t) => t.case === made.id).map((t) => t.grade)).toEqual([1]);
});

it("refuses to copy Starting Files into a Case that can't take the Run, copying nothing", async () => {
  const { ws, engine, side } = await workspace();
  const request = { benchmark: "answers", setup: await side(), k: 1 };
  const trial = (await (await measureOne(engine, request)).done).trials[0]!.runId!;
  await expect(engine.startingFilesFromRun(trial)).rejects.toMatchObject({ code: "run-is-trial" });
  await expect(engine.startingFilesFromRun("none")).rejects.toMatchObject({ code: "unknown-run" });

  const run = await engine.startRun("writer", { text: "7" });
  await run.done;
  const other = await engine.createBenchmark({ name: "Other", inputs: [{ name: "issue", type: "string" }] });
  await expect(engine.addBenchmarkCaseFromRun(other.id, run.id, { startingFiles: true })).rejects.toMatchObject({
    code: "invalid-benchmark",
  });
  expect(existsSync(join(ws.dir, ".telemachus/benchmarks/other/cases"))).toBe(false);

  // Files already in a folder of that name are not the new Case's: it takes another id.
  const first = `run-${run.id.slice(0, 8)}`;
  ws.write({ [`.telemachus/benchmarks/answers/cases/${first}.start/stray.txt`]: "stray" });
  expect((await engine.addBenchmarkCaseFromRun("answers", run.id, { startingFiles: true })).id).toBe(`${first}-2`);
});

it("lists the newest commits of the Workspace", async () => {
  const { ws, engine, base } = await workspace();
  const commits = await engine.recentCommits();
  expect(commits.map((c) => c.commit)).toEqual([git(ws.dir, "rev-parse", "HEAD"), base]);
  expect(commits[0]!.message).toBe("benchmark");
});

it("sets a Benchmark's Trial Confinement settings in its file, keeping the rest, and leaves defaults out", async () => {
  const { ws, engine } = await workspace({ benchmark: `# Ours.\n${BENCHMARK}` });
  const settings = { allowedHosts: ["registry.npmjs.org", "localhost:3000"], allowedEnv: ["CI"], timeLimitMinutes: 5 };

  expect(await engine.setBenchmarkSettings("answers", settings)).toMatchObject(settings);
  expect(read(ws.dir, "answers/benchmark.yaml")).toContain("# Ours.");
  expect(parse(read(ws.dir, "answers/benchmark.yaml"))).toEqual({
    name: "Answers",
    inputs: [{ name: "text", type: "string" }],
    ...settings,
  });

  const none = { allowedHosts: [], allowedEnv: [], timeLimitMinutes: 60 };
  expect(await engine.setBenchmarkSettings("answers", none)).toMatchObject(none);
  expect(parse(read(ws.dir, "answers/benchmark.yaml"))).toEqual({
    name: "Answers",
    inputs: [{ name: "text", type: "string" }],
  });
});

it("refuses Trial Confinement settings that can't be, naming each, and writes nothing", async () => {
  const { ws, engine } = await workspace();
  const before = read(ws.dir, "answers/benchmark.yaml");

  await expect(
    engine.setBenchmarkSettings("answers", {
      allowedHosts: ["https://registry.npmjs.org"],
      allowedEnv: ["A=b"],
      timeLimitMinutes: 0,
    }),
  ).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringMatching(/allowedHosts.*allowedEnv.*timeLimitMinutes/),
  });
  expect(read(ws.dir, "answers/benchmark.yaml")).toBe(before);
});

it("writes and removes a Case's hidden files as it saves the Case, inside its own folder", async () => {
  const { ws, engine } = await workspace();
  const given = { inputs: { text: "7" }, grader: { type: "command" as const, run: "sh check/answer.sh" } };

  const added = await engine.addBenchmarkCase("answers", {
    id: "hidden",
    commit: "HEAD",
    ...given,
    hiddenFileChanges: { write: [{ path: "check/answer.sh", content: base64('test "$(cat answer.txt)" = 7\n') }] },
  });
  expect(added).toMatchObject({ hidden: ["check/answer.sh"], startingFiles: [], problems: [] });
  expect(read(ws.dir, "answers/cases/hidden/check/answer.sh")).toContain("= 7");

  await expect(
    engine.saveBenchmarkCase("answers", "hidden", {
      commit: "HEAD",
      ...given,
      hiddenFileChanges: { write: [{ path: "../hidden.yaml", content: base64("x") }] },
    }),
  ).rejects.toMatchObject({ code: "invalid-benchmark", message: expect.stringContaining("hidden file") });

  const saved = await engine.saveBenchmarkCase("answers", "hidden", {
    commit: "HEAD",
    ...given,
    hiddenFileChanges: { remove: ["check/answer.sh"], write: [{ path: "check/other.sh", content: base64("true\n") }] },
  });
  expect(saved.hidden).toEqual(["check/other.sh"]);
  expect(existsSync(join(ws.dir, ".telemachus/benchmarks/answers/cases/hidden/check/answer.sh"))).toBe(false);
});

it("sets a Benchmark's Run Inputs in its file, keeping the rest, and its Cases then say what no longer matches", async () => {
  const { ws, engine } = await workspace({ benchmark: `# Ours.\n${BENCHMARK}timeLimitMinutes: 5\n` });

  const draft = await engine.setBenchmarkInputs("answers", [
    { name: "text", type: "string", required: true },
    { name: "level", type: "number", required: true },
  ]);

  expect(draft.inputs.map((i) => i.name)).toEqual(["text", "level"]);
  expect(read(ws.dir, "answers/benchmark.yaml")).toContain("# Ours.");
  expect(parse(read(ws.dir, "answers/benchmark.yaml"))).toEqual({
    name: "Answers",
    inputs: [
      { name: "text", type: "string" },
      { name: "level", type: "number" },
    ],
    timeLimitMinutes: 5,
  });
  expect(draft.cases[0]!.problems).toContain('Input "level" is required');
});

it("refuses Run Inputs declared twice or unnamed, and writes nothing", async () => {
  const { ws, engine } = await workspace();
  const before = read(ws.dir, "answers/benchmark.yaml");
  const text = { name: "text", type: "string" as const, required: true };

  await expect(engine.setBenchmarkInputs("answers", [text, text])).rejects.toMatchObject({
    code: "invalid-benchmark",
    message: expect.stringContaining('Run Input "text" is declared twice'),
  });
  await expect(engine.setBenchmarkInputs("answers", [{ ...text, name: "" }])).rejects.toMatchObject({
    code: "invalid-benchmark",
  });
  expect(read(ws.dir, "answers/benchmark.yaml")).toBe(before);
});

it("gives the hash of a Workflow's Setup as the working copy has it, the one a Benchmark Run of it measures", async () => {
  const { ws, engine } = await workspace();
  const { hash } = await engine.workflowSetup("writer");

  const run = await (await measureOne(engine, { benchmark: "answers", k: 1, concurrency: 1 })).done;
  expect(run.measured?.setup).toBe(hash);

  writeFileSync(join(ws.dir, ".telemachus/workflows/writer.yaml"), `${WRITER}\n# changed\n`);
  expect((await engine.workflowSetup("writer")).hash).not.toBe(hash);
  await expect(engine.workflowSetup("nobody")).rejects.toMatchObject({ code: "unknown-workflow" });
});
