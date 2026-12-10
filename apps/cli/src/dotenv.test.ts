// FEAT-48: --env-file on cap launch and cap capsule create.
import { test } from "node:test";
import assert from "node:assert/strict";
import { envFromFlags, parseDotenv } from "./dotenv.js";

test("reads KEY=value lines, comments, export, quotes and escapes", () => {
  const env = parseDotenv(
    [
      "# app",
      "PORT=8080",
      "export MODE=dev",
      "URL=https://x.test/?a=1&b=2 # trailing comment",
      "S='as # written\\n'",
      'D="two\\nlines \\"q\\""',
      'CERT="-----BEGIN-----',
      "abc",
      '-----END-----"',
      "HOME_DIR=${HOME}/x",
      "EMPTY=",
      "PORT=9090",
    ].join("\r\n"),
  );
  assert.deepEqual(env, {
    MODE: "dev",
    URL: "https://x.test/?a=1&b=2",
    S: "as # written\\n",
    D: 'two\nlines "q"',
    CERT: "-----BEGIN-----\nabc\n-----END-----",
    HOME_DIR: "${HOME}/x",
    EMPTY: "",
    PORT: "9090",
  });
});

test("a line the API would refuse is an error naming the file and line, never its text", () => {
  for (const [text, why] of [
    ["A=1\nsecret-without-equals\n", /prod\.env line 2: expected KEY=value/],
    ["A=1\nMY-KEY=hunter2\n", /prod\.env line 2: the name must be/],
    ['A=1\nB="hunter2\n', /prod\.env line 2: the double quote is never closed/],
  ] as const) {
    assert.throws(() => parseDotenv(text, "prod.env"), (e: Error) => why.test(e.message) && !/hunter2|secret-without/.test(e.message));
  }
});

test("--env wins over --env-file, files apply in order, nothing given is undefined", () => {
  const files: Record<string, string> = { a: "X=1\nY=1\n", b: "Y=2\n" };
  const read = (p: string) => files[p];
  assert.deepEqual(envFromFlags(["a", "b"], { X: "flag" }, read), { X: "flag", Y: "2" });
  assert.deepEqual(envFromFlags(undefined, { X: "1" }, read), { X: "1" });
  assert.equal(envFromFlags(undefined, undefined, read), undefined);
  assert.equal(envFromFlags([], undefined, read), undefined);
});

test("a missing file says so", () => {
  const read = () => {
    throw Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" });
  };
  assert.throws(() => envFromFlags(["nope.env"], undefined, read), /Cannot read --env-file nope\.env: no such file/);
});
