"""Launch a capsule, run a command, write and read a file, then destroy it.

    pip install capsulate
    export CAPSULATE_API_KEY=cap_live_...
    python quickstart.py
"""

from capsulate import Capsulate

cap = Capsulate()

# A headless Ubuntu capsule; the `with` block destroys it at the end.
with cap.capsules.launch(template="ubuntu", size="2c4g") as box:
    print("capsule", box.id, box.status)

    out = box.run("uname -a && python3 --version")
    print(out["stdout"])

    box.write_file("/tmp/hello.py", "print('hello from a capsule')\n")
    print(box.run("python3 /tmp/hello.py")["stdout"])
    print(box.read_text("/tmp/hello.py"))

    # Save the state and launch it again later with cap.capsules.launch(snapshot=snap["id"]).
    snap = box.snapshot("after-hello")
    print("snapshot", snap.get("id"))
