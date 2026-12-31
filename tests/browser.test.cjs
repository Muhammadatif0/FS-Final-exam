// Three browser journeys. Needs a built app; starts its own SQL.js server.
const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const base = "http://127.0.0.1:3198";
let server, browser;
async function sign(role, id, viewport = { width: 1366, height: 900 }) {
  const page = await (await browser.newContext({ viewport })).newPage();
  await page.goto(base + "/#/dive/" + id + "/contacts");
  await page.locator("select[name=name]").selectOption(role);
  await page.locator("input[type=password]").fill(role + "-local");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.goto(base + "/#/dive/" + id + "/contacts");
  return page;
}
const shot = (page, name) => {
  if (!process.env.SCREENSHOTS) return;
  fs.mkdirSync("evidence/screens", { recursive: true });
  return page.screenshot({
    path: `evidence/screens/${name}.png`,
    fullPage: true,
  });
};
describe(
  "browser",
  { skip: !process.env.TEST_DATABASE_URL && !process.env.E2E && "set E2E=1" },
  () => {
    before(async () => {
      fs.rmSync("e2e.sqlite", { force: true });
      const env = { ...process.env, PORT: "3198", DB_FILE: "e2e.sqlite" };
      delete env.DATABASE_URL;
      server = spawn("node", ["dist/main.js"], { env, stdio: "ignore" });
      for (let i = 0; i < 60; i++) {
        try {
          await fetch(base + "/health");
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
      browser = await require("playwright").chromium.launch();
    });
    after(async () => {
      await browser?.close();
      server?.kill();
    });

    test(
      "pilot sends and relay resolves; other session updates within 10 s",
      { timeout: 60000 },
      async () => {
        const pilot = await sign("pilot", "journey"),
          relay = await sign("relay", "journey", { width: 390, height: 844 });
        await pilot.getByRole("button", { name: "Launch dive" }).click();
        await pilot.getByRole("button", { name: "Send TX" }).click();
        await relay
          .getByRole("button", { name: "Report received" })
          .waitFor({ timeout: 10000 });
        await pilot
          .getByRole("heading", { name: /Recommendation|Horizon/ })
          .waitFor();
        await shot(relay, "relay-390-pending");
        assert.ok(
          (
            await relay
              .getByRole("button", { name: "Report received" })
              .boundingBox()
          ).y < 844,
        );
        await relay.getByRole("button", { name: "Report received" }).click();
        await pilot
          .getByRole("button", { name: "Send B", exact: true })
          .or(pilot.getByRole("button", { name: "Wait" }))
          .first()
          .waitFor({ timeout: 10000 });
        await pilot
          .getByRole("heading", { name: /Recommendation for W2/ })
          .waitFor();
        await shot(pilot, "mission-desk-1366");
        assert.ok(
          await relay.evaluate(
            () => document.documentElement.scrollWidth <= 390,
          ),
        );
      },
    );
    test(
      "direct link to a historical version disables commands",
      { timeout: 30000 },
      async () => {
        const page = await sign("pilot", "journey");
        await page.goto(base + "/#/dive/journey/contacts?v=1");
        await page.getByText("HISTORICAL, commands disabled").waitFor();
        assert.ok(
          await page.getByRole("button", { name: "Wait" }).isDisabled(),
        );
        await shot(page, "historical-v1");
      },
    );
    test(
      "scientist reads evidence and the journal",
      { timeout: 60000 },
      async () => {
        const { request, login } = require("../scripts/rehearsal.cjs");
        process.env.BASE_URL = base;
        const page = await sign("scientist", "journey");
        await page.getByRole("link", { name: "Signal room" }).click();
        await page.getByRole("heading", { name: "Insufficient" }).waitFor();
        await page.getByRole("link", { name: "Black box" }).click();
        await page
          .getByRole("heading", { name: "Mission statement" })
          .waitFor();
        await page
          .getByRole("link", { name: /before v/ })
          .first()
          .waitFor();
        await shot(page, "journal");
      },
    );
  },
);
