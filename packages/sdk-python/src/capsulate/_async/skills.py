"""Skills, runs, lessons and the inbox (Phase SK): learn once, repeat in minutes.

A skill is an Agent Skills folder (SKILL.md, the open standard) plus ``capsulate/skill.json``: the environment it was
learned on, procedures (parameterized run steps), checks and traps. Every write makes a new version; nothing replaces
the version that runs until it is approved. A run is a skill's procedure (or a list of steps) in the background:
where ``run_actions`` would stop, a run waits for an answer, a retry, a skip or a fix.

This file is the source of ``capsulate/_sync/skills.py``: ``tools/unasync.py`` writes it.
"""

from __future__ import annotations

from typing import (
    TYPE_CHECKING,
    Any,
    Callable,
    Dict,
    List,
    Mapping,
    Optional,
    Sequence,
    Tuple,
    Union,
)

from .._http import Request, enc
from .._util import TASK_FILES_DIR, b64, camel_keys, check_task_extras, drop_none, skill_md_name, task_files_line
from ..errors import CapsulateError
from ..models import (
    InboxItem,
    Lesson,
    LessonAudioResult,
    LessonDigest,
    LessonEventPage,
    LessonNoteResult,
    Run,
    RunLimits,
    RunModel,
    RunModelOptions,
    Skill,
    SkillDetail,
    SkillEnvironmentResult,
    SkillVersion,
)
from ..types import RunStep, TaskFile

if TYPE_CHECKING:  # pragma: no cover
    from .client import AsyncCapsulate

FINISHED = ("succeeded", "failed", "cancelled")
WAITING = ("needs_input", "needs_help")


def _transient(e: CapsulateError) -> bool:
    """A dropped poll (status 0: a reset, a timeout) or a gateway's answer instead of the API's."""
    return e.status in (0, 502, 503, 504)


class AsyncSkills:
    """The team's skill library. A skill is named by its name (looked up in your team) or its ``skl_`` id."""

    def __init__(self, client: AsyncCapsulate) -> None:
        self._c = client

    async def _ref(self, skill: str, team_id: Optional[str]) -> Tuple[str, Dict[str, Any]]:
        query: Dict[str, Any] = {}
        if not skill.startswith("skl_"):
            tid = await self._c._team_or_none(team_id)
            if tid:
                query["teamId"] = tid
        return f"/skills/{enc(skill)}", query

    async def _send(self, method: str, path: str, query: Mapping[str, Any], body: Any = None, *, raw: bool = False) -> Any:
        return await self._c._send(Request(method, path, query=drop_none(query) or None, body=body, raw=raw))

    async def list(self, *, q: Optional[str] = None, status: Optional[str] = None, team_id: Optional[str] = None) -> List[Skill]:
        """The team's library; ``q`` matches the name or the description, ``status`` is ``active`` or ``archived``."""
        tid = await self._c.team_id(team_id)
        res = await self._send("GET", "/skills", {"teamId": tid, "q": q, "status": status})
        return list((res or {}).get("skills") or [])

    async def get(self, skill: str, *, version: Optional[int] = None, team_id: Optional[str] = None) -> SkillDetail:
        """A skill with its current version (or the version asked for)."""
        path, query = await self._ref(skill, team_id)
        res: SkillDetail = await self._send("GET", path, {**query, "version": version})
        return res

    async def create(self, *, team_id: Optional[str] = None, **fields: Any) -> SkillDetail:
        """A new skill and its first version (current unless ``state`` says otherwise). Fields in snake_case or the
        API's names: ``name``, ``description``, ``instructions`` (or a whole ``skill_md``), ``spec`` (procedures,
        checks, traps), ``files``, ``note``, ``state``, ``source``..."""
        tid = await self._c.team_id(team_id)
        res: SkillDetail = await self._send("POST", "/skills", {}, {**camel_keys(fields), "teamId": tid})
        return res

    async def add_version(self, skill: str, *, team_id: Optional[str] = None, **fields: Any) -> SkillDetail:
        """A new version: what it leaves out is kept from its base version. Proposed by default."""
        path, query = await self._ref(skill, team_id)
        res: SkillDetail = await self._send("POST", f"{path}/versions", query, camel_keys(fields))
        return res

    async def save(self, *, team_id: Optional[str] = None, **fields: Any) -> SkillDetail:
        """Save what you learned: create the skill, or add a proposed version when the team already has one by that
        name (from ``name`` or the SKILL.md)."""
        try:
            return await self.create(team_id=team_id, **fields)
        except CapsulateError as e:
            name = fields.get("name") or skill_md_name(fields.get("skill_md") or fields.get("skillMd"))
            if e.status != 409 or not name:
                raise
            return await self.add_version(str(name), team_id=team_id, **fields)

    async def versions(self, skill: str, *, team_id: Optional[str] = None) -> List[SkillVersion]:
        """A skill's versions, newest first, without their content."""
        path, query = await self._ref(skill, team_id)
        res = await self._send("GET", f"{path}/versions", query)
        return list((res or {}).get("versions") or [])

    async def version(self, skill: str, version: int, *, team_id: Optional[str] = None) -> SkillVersion:
        """One version with its content."""
        path, query = await self._ref(skill, team_id)
        res: SkillVersion = await self._send("GET", f"{path}/versions/{int(version)}", query)
        return res

    async def approve(
        self, skill: str, version: int, *, force: Optional[bool] = None, note: Optional[str] = None, team_id: Optional[str] = None
    ) -> SkillDetail:
        """Make a version current. It needs a passing rehearsal unless ``force`` (the owner skipping it)."""
        path, query = await self._ref(skill, team_id)
        res: SkillDetail = await self._send("POST", f"{path}/versions/{int(version)}/approve", query, drop_none({"force": force, "note": note}))
        return res

    async def reject(self, skill: str, version: int, *, team_id: Optional[str] = None) -> SkillDetail:
        """Reject a draft or proposed version."""
        path, query = await self._ref(skill, team_id)
        res: SkillDetail = await self._send("POST", f"{path}/versions/{int(version)}/reject", query, {})
        return res

    async def rollback(self, skill: str, version: int, *, team_id: Optional[str] = None) -> SkillDetail:
        """Make an earlier version current again."""
        path, query = await self._ref(skill, team_id)
        res: SkillDetail = await self._send("POST", f"{path}/rollback", query, {"version": int(version)})
        return res

    async def environment(
        self,
        skill: str,
        session_id: str,
        *,
        setup: Optional[str] = None,
        size: Optional[str] = None,
        note: Optional[str] = None,
        state: Optional[str] = None,
        force: Optional[bool] = None,
        team_id: Optional[str] = None,
    ) -> SkillEnvironmentResult:
        """Save a capsule as the skill's environment: it becomes a saved template (the software as it is now) and a new
        version of the skill launches from it (``capsules.create(skill=...)``). ``setup`` is the procedure a launch
        runs once the capsule is ACTIVE."""
        path, query = await self._ref(skill, team_id)
        body = drop_none({"sessionId": session_id, "setup": setup, "size": size, "note": note, "state": state, "force": force})
        res: SkillEnvironmentResult = await self._send("POST", f"{path}/environment", query, body)
        return res

    async def rehearse(
        self, skill: str, version: int, *, session_id: Optional[str] = None, keep: bool = False, team_id: Optional[str] = None
    ) -> Run:
        """Rehearse a version, in a fresh capsule launched from its environment (destroyed after unless ``keep``) or on
        ``session_id``: its fingerprint, then every check. Follow the run with ``cap.runs.wait(run["runId"])``."""
        path, query = await self._ref(skill, team_id)
        body: Dict[str, Any] = drop_none({"sessionId": session_id})
        if keep:
            body["keep"] = True
        res: Run = await self._send("POST", f"{path}/versions/{int(version)}/rehearse", query, body)
        return res

    async def update(
        self, skill: str, *, status: Optional[str] = None, rehearse_weekly: Optional[bool] = None, team_id: Optional[str] = None
    ) -> SkillDetail:
        """Archive (``status="archived"``) or restore a skill, or turn its weekly rehearsal on or off."""
        path, query = await self._ref(skill, team_id)
        res: SkillDetail = await self._send("PATCH", path, query, drop_none({"status": status, "rehearseWeekly": rehearse_weekly}))
        return res

    async def set_weekly(self, skill: str, on: bool, *, team_id: Optional[str] = None) -> SkillDetail:
        """Rehearse the current version every week (in a fresh capsule), to notice when the software changes."""
        return await self.update(skill, rehearse_weekly=on, team_id=team_id)

    async def delete(self, skill: str, *, team_id: Optional[str] = None) -> None:
        path, query = await self._ref(skill, team_id)
        await self._send("DELETE", path, query)

    async def export(self, skill: str, *, version: Optional[int] = None, team_id: Optional[str] = None) -> bytes:
        """The skill folder as a zip (``<name>/SKILL.md``, ``<name>/capsulate/skill.json``, its files)."""
        path, query = await self._ref(skill, team_id)
        res: bytes = await self._send("GET", f"{path}/export", {**query, "version": version}, raw=True)
        return res

    async def file(self, skill: str, file_path: str, *, version: Optional[int] = None, team_id: Optional[str] = None) -> bytes:
        """One file of a version (``SKILL.md`` and ``capsulate/skill.json`` included)."""
        path, query = await self._ref(skill, team_id)
        parts = "/".join(enc(p) for p in file_path.split("/"))
        res: bytes = await self._send("GET", f"{path}/files/{parts}", {**query, "version": version}, raw=True)
        return res

    async def import_(self, zip: Optional[Union[bytes, bytearray]] = None, *, team_id: Optional[str] = None, **fields: Any) -> SkillDetail:
        """Import a skill folder: a zip's bytes, or its parts (``skill_md``, ``spec``, ``files``). A skill of the same
        name gets a proposed version."""
        tid = await self._c.team_id(team_id)
        body = camel_keys(fields)
        if zip is not None:
            body["zipB64"] = b64(bytes(zip))
        res: SkillDetail = await self._send("POST", "/skills/import", {}, {**body, "teamId": tid})
        return res


class AsyncRuns:
    """Runs: a skill's procedure, or a list of steps, in the background, with no 90-second limit::

        run = await cap.runs.start(session_id=box.id, skill="krita-painting", inputs={"subject": "a cat"})
        r = await cap.runs.wait(run["runId"])          # until it finishes or needs you
        if r["status"] == "needs_input":               # r["waiting"]["question"]
            await cap.runs.answer(r["runId"], {"hex": "#6f8b85"})

    A task (decision 95) is a job in plain words that a model does on the capsule's screen; each action is a step::

        t = await cap.runs.task("Sum the invoices in ~/Downloads", session_id=box.id,
                                model={"provider": "anthropic", "key": "ANTHROPIC_KEY"})
        r = await cap.runs.wait(t["runId"])            # needs_input when the model asks you something
        if r["status"] == "needs_input":
            await cap.runs.reply(r["runId"], "Only December's")
            r = await cap.runs.wait(r["runId"])
        print(r.get("report"), r.get("usage"))
    """

    def __init__(self, client: AsyncCapsulate) -> None:
        self._c = client

    async def start(
        self,
        *,
        session_id: Optional[str] = None,
        skill: Optional[str] = None,
        version: Optional[int] = None,
        procedure: Optional[str] = None,
        inputs: Optional[Mapping[str, Any]] = None,
        steps: Optional[Sequence[RunStep]] = None,
        frames: Optional[Mapping[str, Any]] = None,
        launch: Optional[bool] = None,
        keep: Optional[bool] = None,
        label: Optional[str] = None,
        team_id: Optional[str] = None,
        task: Optional[str] = None,
        model: Optional[RunModel] = None,
        capsule: Optional[Mapping[str, Any]] = None,
        limits: Optional[RunLimits] = None,
    ) -> Run:
        """Start a run. With ``skill`` and no ``steps``, its ``procedure`` (``main`` by default) runs with ``inputs``.
        ``launch=True`` launches a capsule from the skill's environment for it (destroyed after unless ``keep``).
        ``task`` with ``model`` has a model do a job in plain words instead (see :meth:`task`)."""
        body = drop_none(
            {
                "sessionId": session_id,
                "skill": skill,
                "version": version,
                "procedure": procedure,
                "inputs": dict(inputs) if inputs is not None else None,
                "steps": [dict(s) for s in steps] if steps is not None else None,
                "frames": dict(frames) if frames is not None else None,
                "launch": launch,
                "keep": keep,
                "label": label,
                "task": task,
                "model": dict(model) if model is not None else None,
                "capsule": dict(capsule) if capsule is not None else None,
                "limits": dict(limits) if limits is not None else None,
            }
        )
        tid = team_id or (None if session_id else await self._c._team_or_none())
        if tid:
            body["teamId"] = tid
        res: Run = await self._c._send(Request("POST", "/runs", body=body))
        return res

    async def task(
        self,
        task: str,
        *,
        model: RunModel,
        session_id: Optional[str] = None,
        capsule: Optional[Mapping[str, Any]] = None,
        limits: Optional[RunLimits] = None,
        keep: Optional[bool] = None,
        label: Optional[str] = None,
        team_id: Optional[str] = None,
        env: Optional[Mapping[str, str]] = None,
        files: Optional[Sequence[TaskFile]] = None,
        files_dir: Optional[str] = None,
    ) -> Run:
        """Start a task: a model does the job on the capsule (``session_id``, or ``capsule`` to launch one, such as
        ``{"templateId": "ubuntu-22.04-desktop"}``). ``model`` is the Capsulate model (``{"provider": "capsulate"}``,
        paid in credits) or the team's own key by the name it is saved under (``{"provider": "anthropic",
        "key": "ANTHROPIC_KEY"}`` or ``{"provider": "openai", "key": "OPENAI_KEY"}``; with an Anthropic key,
        ``"agent": "claude-code"`` has Claude Code do it inside a Linux capsule).

        ``env`` gives the task's variables: a new ``capsule`` gets them at launch (the server keeps their names, never
        their values), a running one (``session_id``) as secret variables before the task starts. ``files``
        (``[{"name": "invoices.csv", "content": b"..."}]``, at most 5 of 10 MiB each) are copied to the desktop
        (``files_dir``, default ``/home/capsulate/Desktop``) of a running capsule before the model starts, and the
        task's words name them; a capsule the run launches cannot take them yet, so launch it first."""
        problem = check_task_extras(session_id, env, files)
        if problem:
            raise ValueError(f"runs.task: {problem}")
        if env and capsule is not None:
            capsule = {**capsule, "env": {**dict(capsule.get("env") or {}), **env}}
        elif env and session_id:
            await self._c.capsules.attach(session_id).set_env(env, secret=True)
        if files and session_id:
            folder = (files_dir or TASK_FILES_DIR).rstrip("/")
            box = self._c.capsules.attach(session_id)
            for f in files:
                await box.write_file(f"{folder}/{f['name']}", f["content"])
            task = task + task_files_line([f["name"] for f in files], folder)
        return await self.start(
            task=task, model=model, session_id=session_id, capsule=capsule, limits=limits, keep=keep, label=label, team_id=team_id
        )

    async def models(self, *, team_id: Optional[str] = None) -> RunModelOptions:
        """Which models the team's tasks may run on now, and why the Capsulate model is not open when it is not."""
        tid = team_id or await self._c._team_or_none()
        res: RunModelOptions = await self._c._send(Request("GET", "/runs/models", query={"teamId": tid} if tid else None))
        return res

    async def get(self, run_id: str, *, wait_ms: Optional[int] = None, after: Optional[int] = None) -> Run:
        """The run. ``wait_ms`` (at most 25000) waits for news; ``after`` (a done count) returns only the later steps."""
        query: Dict[str, Any] = {}
        if wait_ms:
            query["waitMs"] = min(int(wait_ms), 25000)
        if after is not None:
            query["after"] = after
        min_timeout = (query.get("waitMs", 0) / 1000) + 30
        res: Run = await self._c._send(Request("GET", f"/runs/{enc(run_id)}", query=query or None, min_timeout=min_timeout))
        return res

    async def wait(self, run_id: str, *, timeout: float = 1800.0, on_progress: Optional[Callable[[Run], Any]] = None) -> Run:
        """Wait until the run finishes or needs you (``needs_input``, ``needs_help``), long-polling; ``on_progress``
        sees the steps as they run. Gives up after ``timeout`` seconds (30 minutes) and returns the run as it is. A
        poll the network drops (a reset, a gateway's 502, 503 or 504) is asked again, a little later each time."""
        deadline = self._c._clock() + timeout
        after = -1
        full: Optional[Run] = None
        misses = 0
        while True:
            try:
                r = await self.get(run_id, wait_ms=25000, after=None if after < 0 else after)
                misses = 0
            except CapsulateError as e:
                if not _transient(e) or self._c._clock() >= deadline:
                    raise
                misses += 1
                await self._c._sleep(min(0.5 * 2 ** (misses - 1), 8.0))
                continue
            if full is not None and r.get("steps") is not None:
                full = {**r, "steps": [*(full.get("steps") or []), *(r.get("steps") or [])]}
            else:
                full = r
            if r.get("steps") and on_progress:
                on_progress(r)
            after = int(r.get("done") or 0)
            if r.get("status") in FINISHED or r.get("status") in WAITING or self._c._clock() >= deadline:
                assert full is not None
                return full

    async def continue_(
        self,
        run_id: str,
        *,
        values: Optional[Mapping[str, Any]] = None,
        steps: Optional[Sequence[RunStep]] = None,
        action: Optional[str] = None,
        note: Optional[str] = None,
    ) -> Run:
        """Answer a waiting run: ``values`` for its question, ``steps`` to run instead of a stuck step, or ``action``
        ``retry`` or ``skip``."""
        body = drop_none(
            {
                "values": dict(values) if values is not None else None,
                "steps": [dict(s) for s in steps] if steps is not None else None,
                "action": action,
                "note": note,
            }
        )
        res: Run = await self._c._send(Request("POST", f"/runs/{enc(run_id)}/continue", body=body))
        return res

    async def answer(self, run_id: str, values: Mapping[str, Any], note: Optional[str] = None) -> Run:
        """Answer the run's question with the values it asks for."""
        return await self.continue_(run_id, values=values, note=note)

    async def reply(self, run_id: str, answer: str) -> Run:
        """Answer a task's question (the model asked you something and waits)."""
        return await self.continue_(run_id, values={"answer": answer})

    async def retry(self, run_id: str) -> Run:
        """Run the stuck step again (after fixing what made it fail)."""
        return await self.continue_(run_id, action="retry")

    async def skip(self, run_id: str) -> Run:
        """Go on without the stuck step."""
        return await self.continue_(run_id, action="skip")

    async def fix(self, run_id: str, steps: Sequence[RunStep], note: Optional[str] = None) -> Run:
        """Run these steps instead of the stuck one; they become a proposed version of the skill."""
        return await self.continue_(run_id, steps=steps, note=note)

    async def cancel(self, run_id: str) -> Run:
        """Stop the run (a waiting run at once, a running one at its next step)."""
        res: Run = await self._c._send(Request("POST", f"/runs/{enc(run_id)}/cancel", body={}))
        return res

    async def list(
        self,
        *,
        skill: Optional[str] = None,
        session_id: Optional[str] = None,
        status: Optional[str] = None,
        kind: Optional[str] = None,
        limit: Optional[int] = None,
        team_id: Optional[str] = None,
    ) -> List[Run]:
        """The team's runs, newest first, without their timelines."""
        tid = team_id or await self._c._team_or_none()
        query = drop_none({"teamId": tid, "skill": skill, "sessionId": session_id, "status": status, "kind": kind, "limit": limit or None})
        res = await self._c._send(Request("GET", "/runs", query=query or None))
        return list((res or {}).get("runs") or [])


class AsyncInbox:
    """What waits for someone in the team: runs that ask a question or are stuck, versions waiting for approval,
    failed rehearsals, skills whose software changed. An item leaves by itself when it is dealt with."""

    def __init__(self, client: AsyncCapsulate) -> None:
        self._c = client

    async def list(self, *, team_id: Optional[str] = None) -> List[InboxItem]:
        tid = team_id or await self._c._team_or_none()
        res = await self._c._send(Request("GET", "/inbox", query={"teamId": tid} if tid else None))
        return list((res or {}).get("items") or [])


class AsyncLessons:
    """Teaching sessions a skill is learned from. While a lesson records on a capsule, every action there through the
    API is logged, notes and marks go in, and keyframes are taken; at the end the digest puts it in plain words for
    the AI to write the skill, or ``draft`` makes one."""

    def __init__(self, client: AsyncCapsulate) -> None:
        self._c = client

    async def _post(self, path: str, body: Any = None) -> Any:
        return await self._c._send(Request("POST", path, body=body))

    async def start(
        self,
        session_id: str,
        title: str,
        *,
        goal: Optional[str] = None,
        mode: Optional[str] = None,
        skill_id: Optional[str] = None,
        video: Optional[bool] = None,
        voice: Optional[bool] = None,
        voice_language: Optional[str] = None,
        no_keyframes: Optional[bool] = None,
        team_id: Optional[str] = None,
    ) -> Lesson:
        """Start a lesson on a capsule (one at a time per capsule). ``mode`` is ``human`` (a person shows) or ``ai``."""
        body = drop_none(
            {
                "sessionId": session_id,
                "title": title,
                "goal": goal,
                "mode": mode,
                "skillId": skill_id,
                "video": video,
                "voice": voice,
                "voiceLanguage": voice_language,
                "noKeyframes": no_keyframes,
            }
        )
        tid = team_id or await self._c._team_or_none()
        if tid:
            body["teamId"] = tid
        res: Lesson = await self._post("/lessons", body)
        return res

    async def get(self, lesson_id: str) -> Lesson:
        res: Lesson = await self._c._send(Request("GET", f"/lessons/{enc(lesson_id)}"))
        return res

    async def on_capsule(self, session_id: str) -> Optional[Lesson]:
        """The lesson recording (or paused) on a capsule, or None when none is."""
        try:
            res: Lesson = await self._c._send(Request("GET", f"/sessions/{enc(session_id)}/lesson"))
            return res
        except CapsulateError as e:
            if e.status == 404:
                return None
            raise

    async def list(self, *, status: Optional[str] = None, limit: Optional[int] = None, team_id: Optional[str] = None) -> List[Lesson]:
        """The team's lessons, newest first."""
        tid = team_id or await self._c._team_or_none()
        query = drop_none({"teamId": tid, "status": status, "limit": limit or None})
        res = await self._c._send(Request("GET", "/lessons", query=query or None))
        return list((res or {}).get("lessons") or [])

    async def note(
        self, lesson_id: str, text: str, *, mark: Optional[Mapping[str, int]] = None, screenshot: Optional[bool] = None
    ) -> LessonNoteResult:
        """Add a note; ``mark`` a region of the screen (``{"x", "y", "w", "h"}``) with it, or take a keyframe."""
        body = drop_none({"text": text, "mark": dict(mark) if mark else None, "screenshot": screenshot})
        res: LessonNoteResult = await self._post(f"/lessons/{enc(lesson_id)}/notes", body)
        return res

    async def pause(self, lesson_id: str) -> Lesson:
        res: Lesson = await self._post(f"/lessons/{enc(lesson_id)}/pause", {})
        return res

    async def resume(self, lesson_id: str) -> Lesson:
        res: Lesson = await self._post(f"/lessons/{enc(lesson_id)}/resume", {})
        return res

    async def finish(self, lesson_id: str) -> Lesson:
        """End the lesson: its last events are saved and what changed on the capsule is noted."""
        res: Lesson = await self._post(f"/lessons/{enc(lesson_id)}/finish", {})
        return res

    async def discard(self, lesson_id: str) -> None:
        """Delete the lesson, its events and its keyframes."""
        await self._post(f"/lessons/{enc(lesson_id)}/discard", {})

    async def add_audio(
        self,
        lesson_id: str,
        data: Union[bytes, bytearray],
        *,
        part: int,
        seq: int,
        start: Optional[float] = None,
        last: Optional[bool] = None,
        content_type: Optional[str] = None,
    ) -> LessonAudioResult:
        """Send a chunk of the teacher's voice (a lesson started with ``voice``), in order: part 1, 2... (a pause ends
        one), ``seq`` 0, 1... within a part; the first chunk says where the part starts on the lesson clock
        (``start``), the last (it may be empty) sends the part to be turned into text. At most 4 MB a chunk."""
        body = drop_none({"part": part, "seq": seq, "start": start, "last": last, "contentType": content_type, "data": b64(bytes(data))})
        res: LessonAudioResult = await self._post(f"/lessons/{enc(lesson_id)}/audio", body)
        return res

    async def events(self, lesson_id: str, *, after: Optional[int] = None, limit: Optional[int] = None) -> LessonEventPage:
        """The lesson's events after a seq, a page at a time (``next`` is the seq to ask after)."""
        query = drop_none({"after": after or None, "limit": limit or None})
        res: LessonEventPage = await self._c._send(Request("GET", f"/lessons/{enc(lesson_id)}/events", query=query or None))
        return res

    async def digest(self, lesson_id: str) -> LessonDigest:
        """The lesson in plain words: what the AI reads to write the skill."""
        res: LessonDigest = await self._c._send(Request("GET", f"/lessons/{enc(lesson_id)}/digest"))
        return res

    async def frame(self, lesson_id: str, n: int) -> bytes:
        """A keyframe (JPEG bytes)."""
        res: bytes = await self._c._send(Request("GET", f"/lessons/{enc(lesson_id)}/frames/{int(n)}", raw=True))
        return res

    async def draft(self, lesson_id: str, *, skill: Optional[str] = None, description: Optional[str] = None) -> SkillDetail:
        """A draft version from a finished lesson: a new skill (name it with ``skill``), or a new procedure in one."""
        res: SkillDetail = await self._post(f"/lessons/{enc(lesson_id)}/draft", drop_none({"skill": skill, "description": description}))
        return res


__all__ = ["AsyncInbox", "AsyncLessons", "AsyncRuns", "AsyncSkills"]
