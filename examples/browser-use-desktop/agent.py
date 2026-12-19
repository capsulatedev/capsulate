# browser-use on a real desktop. The agent drives the Chrome on the capsule's screen through its DevTools port
# (127.0.0.1:9222, open only inside the capsule), so the person who opens the live link sees every page and click.
# OPENAI_API_KEY comes in on stdin from the program that started this, never on a command line.
import asyncio
import os
import sys

from browser_use import Agent, Browser, ChatOpenAI

TASK = sys.argv[1] if len(sys.argv) > 1 else (
    "Go to https://news.ycombinator.com, open the top story's comments, "
    "and tell me the story's title and how many comments it has."
)


async def main() -> None:
    browser = Browser(cdp_url="http://127.0.0.1:9222", keep_alive=True)
    agent = Agent(task=TASK, llm=ChatOpenAI(model=os.environ.get("OPENAI_MODEL", "gpt-5.4-mini")), browser=browser)
    history = await agent.run(max_steps=25)
    print("RESULT:", history.final_result())
    # browser-use 1.x: is_successful() is None when the agent answers in plain text without a verdict, as it usually
    # does; only an unfinished run, an explicit False or an empty answer count as failure.
    ok = history.is_done() and history.is_successful() is not False and bool(history.final_result())
    sys.exit(0 if ok else 1)


asyncio.run(main())
