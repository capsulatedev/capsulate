"""Ten capsules in parallel with the asyncio client: each runs the test suite of one branch."""

import asyncio

from capsulate import AsyncCapsulate

BRANCHES = [f"feature-{i}" for i in range(10)]


async def test_branch(cap: AsyncCapsulate, branch: str) -> str:
    async with await cap.capsules.launch(template="ubuntu", size="2c4g") as box:
        await box.run(f"git clone --depth 1 -b {branch} https://github.com/example/app /app")
        out = await box.run("cd /app && make test", timeout_sec=600)
        return f"{branch}: exit {out.get('exitCode')}"


async def main() -> None:
    async with AsyncCapsulate() as cap:
        for line in await asyncio.gather(*(test_branch(cap, b) for b in BRANCHES)):
            print(line)


asyncio.run(main())
