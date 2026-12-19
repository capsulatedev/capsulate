# A Playwright test that runs on the capsule's own desktop, in the Chrome you watch from the live link.
# It attaches to that Chrome over the DevTools port the capsule opens on 127.0.0.1:9222 (inside the capsule
# only), so nothing is downloaded and every step is on screen and in the recording.
import sys
from playwright.sync_api import expect, sync_playwright

with sync_playwright() as p:
    browser = p.chromium.connect_over_cdp("http://127.0.0.1:9222")
    context = browser.contexts[0] if browser.contexts else browser.new_context()
    page = context.new_page()
    page.goto("https://demo.playwright.dev/todomvc/")

    todo = page.get_by_placeholder("What needs to be done?")
    for item in ["Launch a capsule", "Run the test on a real desktop", "Watch it live"]:
        todo.fill(item)
        todo.press("Enter")
        page.wait_for_timeout(600)  # a pace a person can follow; drop it in CI

    items = page.get_by_test_id("todo-item")
    expect(items).to_have_count(3)
    items.nth(0).get_by_role("checkbox").check()
    page.wait_for_timeout(600)
    expect(page.get_by_test_id("todo-count")).to_contain_text("2 items left")

    page.get_by_role("link", name="Completed").click()
    expect(items).to_have_count(1)
    page.screenshot(path="/tmp/capsulate-example/todo.png")
    print("PASS: 3 todos added, 1 completed, 2 left")
    page.close()
    browser.close()  # detaches; the capsule's Chrome keeps running
sys.exit(0)
