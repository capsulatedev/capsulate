// Playwright on a real desktop. The test (test_todo.py) runs inside a Capsulate Linux desktop, in the Chrome on
// its screen, so you can watch every step live and replay the recording afterwards; this program sets it up,
// runs it and brings back the result and a screenshot.
//
//   npm install
//   export CAPSULATE_API_KEY="cap_live_..."   # dashboard: Settings, API and Keys
//   npm start
import { readFileSync, writeFileSync } from "node:fs";
import { Capsulate } from "@capsulate/sdk";

if (!process.env.CAPSULATE_API_KEY) {
  console.error("Set CAPSULATE_API_KEY first (dashboard: Settings, API and Keys).");
  process.exit(1);
}

const DIR = "/tmp/capsulate-example";
const cap = new Capsulate();
const t0 = Date.now();
const box = await cap.capsules.launch({ template: "ubuntu-desktop", size: "2c4g", record: true, recordFps: 15 });
console.log(`launched ${box.id} in ${Date.now() - t0} ms`);

let failed = false;
try {
  console.log(`watch it live: ${(await box.consoleLink({ mode: "view" })).url}`);

  // The capsule's Chrome, with its DevTools port open on 127.0.0.1 inside the capsule.
  await box.browser.open("about:blank");

  // Playwright for Python, without a browser download: it attaches to that Chrome. Its driver is a Node binary that
  // needs libatomic.so.1, which the Ubuntu desktop image does not carry; the desktop user has passwordless sudo.
  const setup = await box.exec(
    ["bash", "-lc", [
      `(ldconfig -p | grep -q 'libatomic\\.so\\.1' || (sudo apt-get -qq -o DPkg::Lock::Timeout=120 update && sudo DEBIAN_FRONTEND=noninteractive apt-get -qq -o DPkg::Lock::Timeout=120 install -y libatomic1 >/dev/null))`,
      `mkdir -p ${DIR} && python3 -m venv ${DIR}/venv && ${DIR}/venv/bin/pip install -q playwright`,
    ].join(" && ")],
    { timeoutSec: 300 },
  );
  if (setup.exitCode !== 0) throw new Error(`setup failed:\n${setup.stderr}`);
  console.log("playwright installed");

  await box.writeFile(`${DIR}/test_todo.py`, readFileSync(new URL("../test_todo.py", import.meta.url), "utf8"));
  const run = await box.exec(["bash", "-lc", `cd ${DIR} && venv/bin/python test_todo.py`], { timeoutSec: 180 });
  console.log(run.stdout.trim());
  if (run.exitCode !== 0) {
    failed = true;
    console.error(`test failed (exit ${run.exitCode}):\n${run.stderr}`);
  }

  const shot = await box.readFile(`${DIR}/todo.png`).catch(() => null);
  if (shot) {
    writeFileSync("todo.png", Buffer.from(shot.contentB64, "base64"));
    console.log("saved todo.png, the page as the test left it");
  }
} finally {
  await box.destroy();
  console.log(`destroyed ${box.id} after ${Math.round((Date.now() - t0) / 1000)} s; the recording is on its run page in the dashboard`);
}
process.exit(failed ? 1 : 0);
