"""Long commands through the public API (BUG-131): the pure half, shared by both clients.

api.capsulate.dev sits behind Cloudflare, which ends any request that has no answer after about 2 minutes (HTTP
524), so a single exec call cannot wait for a command that runs up to its 600 s timeout. A command with a timeout
above ``EXEC_SINGLE_CALL_MAX_SEC`` therefore runs as a background job in the capsule: one short call starts it with
its output going to files, then calls that each wait inside the capsule for up to a minute for it to end, then one
call reads the output and one removes the files. The caller gets the same answer as a single exec, and no server
change is needed. The scripts are byte for byte those of the TypeScript SDK (``packages/sdk/src/longexec.ts``).
"""

from __future__ import annotations

import math
import re
import uuid
from dataclasses import dataclass
from typing import Any, List, Mapping, Optional, Sequence

from .errors import CapsulateError

#: The API's exec timeout when the call sets none, and the most it accepts.
EXEC_DEFAULT_TIMEOUT_SEC = 30
EXEC_MAX_TIMEOUT_SEC = 600
#: How much longer than its own timeout an exec's answer may take: the API waits 15 s past it for the node, then the
#: answer crosses the network.
EXEC_ANSWER_MARGIN_SEC = 30
#: About how long one call through api.capsulate.dev can last before its edge answers 524 (measured 2026-12-11).
EDGE_CALL_LIMIT_SEC = 120
#: A command whose timeout is at most this many seconds runs in one call, well inside the edge's limit.
EXEC_SINGLE_CALL_MAX_SEC = 90
#: The longest one waiting call stays in the capsule before it answers "still running". Tests shorten it.
POLL_WAIT_MAX_SEC = 60
#: Where a job's files live in the capsule; the starter removes its own older than a day.
JOB_DIR_PREFIX = "/tmp/capsulate-exec-"
#: How many times one wait is asked, about 50 s in all with the pauses: enough for a deploy's container swap.
POLL_ATTEMPTS = 8

_HEADER = "capsulate-exec:"

# Runs a polled job: argv `poll <waitSec> <final>`, its folder is its own. Prints a header line, then (when the command
# ended, or on the last wait) the command's stdout, and its stderr on stderr. "lost": the job's shell is gone without
# an exit code (killed).
_POLL_SCRIPT = f"""d=$(dirname "$0"); n=$(($1 * 5))
while [ ! -f "$d/rc" ] && [ "$n" -gt 0 ]; do
  if [ -f "$d/pid" ] && ! kill -0 "$(cat "$d/pid")" 2>/dev/null; then
    sleep 0.2; [ -f "$d/rc" ] || {{ echo {_HEADER}lost; cat "$d/out"; cat "$d/err" >&2; exit 0; }}
  fi
  sleep 0.2; n=$((n - 1))
done
if [ -f "$d/rc" ]; then echo "{_HEADER}done:$(cat "$d/rc")"
else echo {_HEADER}running; [ "$2" = 1 ] || exit 0; fi
cat "$d/out"; cat "$d/err" >&2"""

# Starts a job: argv `<dir> <stdin 0|1> <command...>`. It runs as the exec would (same user, working directory and
# variables, since the API's exec wrapper runs this script), in its own session with every stream on a file, so the
# exec that started it ends at once. Prints `started` only after the job is launched; any other answer means nothing
# was started.
_START_SCRIPT = f"""d=$1 i=$2; shift 2
find /tmp -maxdepth 1 -name 'capsulate-exec-*' -user "$(id -u)" -mmin +1440 -exec rm -rf {{}} + 2>/dev/null
command -v setsid >/dev/null 2>&1 || {{ echo {_HEADER}nosetsid; exit 0; }}
mkdir -m 700 "$d" || {{ echo {_HEADER}nodir; exit 0; }}
if [ "$i" = 1 ]; then cat > "$d/in"; else : > "$d/in"; fi
cat > "$d/poll" <<'CAPSULATE_POLL'
{_POLL_SCRIPT}
CAPSULATE_POLL
setsid /bin/sh -c 'd=$1; shift; echo $$ > "$d/pid"; "$@"; echo $? > "$d/rc.tmp"; mv "$d/rc.tmp" "$d/rc"' sh "$d" "$@" < "$d/in" > "$d/out" 2> "$d/err" &
echo {_HEADER}started"""


def exec_wait_sec(timeout_sec: Optional[float]) -> float:
    """How long the client waits for one exec's answer: the command's own timeout plus the margin (BUG-127). A timeout
    over the API's maximum is refused by the API at once, so it counts as the maximum here."""
    if isinstance(timeout_sec, (int, float)) and not isinstance(timeout_sec, bool) and math.isfinite(timeout_sec) and timeout_sec > 0:
        sec = min(float(timeout_sec), EXEC_MAX_TIMEOUT_SEC)
    else:
        sec = EXEC_DEFAULT_TIMEOUT_SEC
    return math.ceil(sec) + EXEC_ANSWER_MARGIN_SEC


_WINDOWS_PROGRAM = re.compile(r"(^|[\\/])(powershell|pwsh|cmd)(\.exe)?$|\.(exe|bat|cmd|ps1)$", re.IGNORECASE)
_DRIVE = re.compile(r"^[a-z]:", re.IGNORECASE)


def looks_windows(cmd: Sequence[str]) -> bool:
    """A program that only runs on Windows: PowerShell, cmd, a .exe or script, a drive or backslash path. A Windows
    capsule has no /bin/sh, so such a command keeps the single call."""
    p = cmd[0] if cmd else ""
    return bool(_WINDOWS_PROGRAM.search(p) or _DRIVE.match(p) or "\\" in p)


def runs_in_background(cmd: Sequence[str], timeout_sec: Optional[float]) -> bool:
    """Whether exec runs this command as a background job: a timeout past the single call's limit that the API accepts
    (an invalid one is sent as is, so the API's own refusal comes back), and not a Windows program."""
    return (
        isinstance(timeout_sec, int)
        and not isinstance(timeout_sec, bool)
        and EXEC_SINGLE_CALL_MAX_SEC < timeout_sec <= EXEC_MAX_TIMEOUT_SEC
        and not looks_windows(cmd)
    )


def new_job_dir() -> str:
    return JOB_DIR_PREFIX + uuid.uuid4().hex[:20]


def start_argv(job_dir: str, cmd: Sequence[str], has_stdin: bool) -> List[str]:
    """The start call's argv. Its first line names the command, so the capsule's activity feed and trace (which show
    the start of an exec's command line) say what runs, not only that a script does."""
    label = re.sub(r"[\r\n]+", " ", " ".join(cmd))[:200]
    script = f"# capsulate, long command in the background: {label}\n{_START_SCRIPT}"
    return ["/bin/sh", "-c", script, "sh", job_dir, "1" if has_stdin else "0", *cmd]


def poll_argv(job_dir: str, wait_sec: int, final: bool) -> List[str]:
    return ["/bin/sh", f"{job_dir}/poll", str(wait_sec), "1" if final else "0"]


def probe_argv(job_dir: str) -> List[str]:
    return ["/bin/sh", "-c", f'if [ -d "$1" ]; then echo {_HEADER}started; else echo {_HEADER}absent; fi', "sh", job_dir]


@dataclass
class Answer:
    """One answer of the job's scripts: ``started``, ``absent``, ``running``, ``done`` (with ``code``), ``lost``, or
    ``other`` when there is no header (a missing job folder, a capsule without /bin/sh)."""

    state: str
    stdout: str
    stderr: str
    code: Optional[int] = None


_ANSWER = re.compile(r"^capsulate-exec:(started|absent|running|lost|done:(-?\d+))$")


def read_answer(res: Any) -> Answer:
    """Splits our header line off an exec answer."""
    r: Mapping[str, Any] = res if isinstance(res, Mapping) else {}
    out = r.get("stdout") or ""
    err = r.get("stderr") or ""
    head, sep, rest = out.partition("\n")
    m = _ANSWER.match(head)
    if not m:
        return Answer("other", out, err)
    if m.group(2) is not None:
        return Answer("done", rest, err, int(m.group(2)))
    return Answer(m.group(1), rest if sep else "", err)


def edge_no_route(e: CapsulateError) -> bool:
    """The edge's own "no route" answer: Traefik's plain-text 404 while a deploy swaps the hub's containers (BUG-135).
    The API's 404 for a capsule that is gone is JSON, and is not asked again."""
    return e.status == 404 and isinstance(e.body, str) and re.match(r"^404 page not found\s*$", e.body) is not None


def transient(e: BaseException) -> bool:
    """Errors worth asking a wait again for: the network, a gateway, the API's 502 when the node did not answer, or the
    edge with no route to the API for a moment. A wait is safe to repeat."""
    if not isinstance(e, CapsulateError):
        return False
    s = e.status
    return s in (0, 502, 503, 504) or 520 <= s <= 524 or edge_no_route(e)


def retry_pause_sec(attempt: int) -> float:
    return min(2.0 * attempt, 10.0)


def gateway_gave_up(e: BaseException) -> bool:
    """A gateway that gave up waiting for the API: Cloudflare's 524, or a 504. Not 502, which the API itself answers
    when the node refuses the command."""
    return isinstance(e, CapsulateError) and e.status in (504, 524)


def gateway_error(e: CapsulateError) -> CapsulateError:
    """BUG-131: say what a gateway's 524 on a single exec means, instead of a bare status."""
    return CapsulateError(
        f"The API's gateway stopped waiting for this command (HTTP {e.status}); one call through api.capsulate.dev ends "
        f"after about {EDGE_CALL_LIMIT_SEC // 60} minutes. The command is still running in the capsule, and its output "
        "is not returned. Start longer work in the background with its output in a log file (on Windows, Start-Process "
        "with -RedirectStandardOutput), and read the file later.",
        status=e.status,
        body=e.body,
        request=e.request,
        retry_after_sec=e.retry_after_sec,
    )


def lost_contact(e: BaseException, job_dir: str) -> CapsulateError:
    err = e if isinstance(e, CapsulateError) else CapsulateError(str(e), status=0)
    return CapsulateError(
        f"Lost contact with the capsule while the command runs in the background ({err}). It goes on running there, "
        f"with its output in {job_dir}/out and {job_dir}/err.",
        status=err.status,
        body=err.body,
        request=err.request,
        retry_after_sec=err.retry_after_sec,
    )


def folder_gone(job_dir: str, path: str) -> CapsulateError:
    return CapsulateError(
        f"The background command's folder {job_dir} is gone from the capsule (did it restart?), so its result is lost.",
        status=0,
        request=("POST", path),
    )


def killed_stderr(stderr: str) -> str:
    sep = "\n" if stderr and not stderr.endswith("\n") else ""
    return f"{stderr}{sep}capsulate: the command ended without an exit code (it was killed)\n"


RUNNERS = {
    "python": lambda c: ["python3", "-c", c],
    "node": lambda c: ["node", "-e", c],
    "powershell": lambda c: ["powershell.exe", "-NoProfile", "-Command", c],
    "bash": lambda c: ["/bin/sh", "-lc", c],
    "sh": lambda c: ["/bin/sh", "-lc", c],
}


def runner_argv(code: str, lang: str) -> List[str]:
    """The argv that runs a snippet: bash (default), sh, python, node or powershell (Windows)."""
    if lang not in RUNNERS:
        raise ValueError(f"lang must be one of {sorted(RUNNERS)}")
    return RUNNERS[lang](code)
