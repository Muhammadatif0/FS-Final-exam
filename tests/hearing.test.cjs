const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const { chromium } = require("playwright");
const base = "http://127.0.0.1:3196";
const dbFile = "hearing.sqlite";
test(
  "Mirror coordinate grid, extra receiver and second browser publication hearing",
  { skip: !process.env.E2E && "set E2E=1", timeout: 90000 },
  async () => {
    fs.rmSync(dbFile, { force: true });
    const env = {
      ...process.env,
      PORT: "3196",
      DB_FILE: dbFile,
      SCENARIO: "mirror",
      RELEASE_ID: "completion-hearing",
    };
    delete env.DATABASE_URL;
    const server = spawn("node", ["dist/main.js"], { env, stdio: "ignore" });
    let a, b;
    try {
      for (let i = 0; i < 60; i++) {
        try {
          if ((await fetch(base + "/health")).ok) break;
        } catch {}
        await new Promise((r) => setTimeout(r, 250));
      }
      async function api(path, token, body) {
        const r = await fetch(base + "/" + path, {
          method: body ? "POST" : "GET",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + token,
          },
          body: body && JSON.stringify(body),
        });
        assert.ok(r.ok, await r.clone().text());
        return r.json();
      }
      const tokens = {};
      for (const role of ["pilot", "relay", "scientist"])
        tokens[role] = (
          await api("login", "", { name: role, password: role + "-local" })
        ).token;
      const dive = "mirror-hearing",
        path = "api/dive/" + dive;
      let version = 0;
      for (const c of require("../data/passage.json")) {
        const role =
          c.action === "resolve"
            ? "relay"
            : c.action === "publish"
              ? "scientist"
              : "pilot";
        await api(path, tokens[role], {
          ...c,
          version,
          key: "hearing-" + version,
        });
        version++;
      }
      const pack = await api(path + "/package", tokens.scientist);
      assert.equal(pack.science.verdict, "Ambiguous");
      assert.equal(pack.score.total, 72);
      const options = {
        executablePath: process.env.CHROMIUM_PATH || undefined,
        args: ["--no-sandbox"],
      };
      a = await chromium.launch(options);
      b = await chromium.launch(options);
      async function page(browser, role, area) {
        const c = await browser.newContext({
          viewport: { width: 1366, height: 900 },
        });
        const p = await c.newPage();
        await p.goto(base + "/#/dive/" + dive + "/" + area + "?v=" + version);
        await p.locator("select[name=name]").selectOption(role);
        await p.locator("input[type=password]").fill(role + "-local");
        await p.getByRole("button", { name: "Sign in" }).click();
        await p.getByRole("button", { name: "Sign out" }).waitFor();
        await p.goto(base + "/#/dive/" + dive + "/" + area + "?v=" + version);
        return p;
      }
      const p = await page(a, "scientist", "signal");
      const q = await page(b, "pilot", "journal");
      await p.getByRole("heading", { name: "Ambiguous" }).waitFor();
      await p
        .getByRole("img", {
          name: "Coordinate grid of surviving explanations (metres)",
        })
        .waitFor();
      const field = p.getByRole("group", {
        name: "Proposed extra receiver (prediction, not evidence)",
      });
      await field.waitFor();
      const before = await field.innerText();
      await field.locator("select").first().selectOption("900");
      const after = await field.innerText();
      assert.notEqual(before, after);
      await q.getByRole("heading", { name: "Mission statement" }).waitFor();
      await q.getByText(/Surface score 72.*Ambiguous/).waitFor();
      const evidenceLink = q.getByRole("link", {
        name: "Export evidence package",
      });
      await evidenceLink.waitFor();
      const second = JSON.parse(
        decodeURIComponent(
          (await evidenceLink.getAttribute("href"))
            .split(",")
            .slice(1)
            .join(","),
        ),
      );
      assert.deepEqual(second.science, pack.science);
      assert.deepEqual(second.score, pack.score);
      assert.equal(second.version, version);
      assert.equal(second.release, pack.release);
      assert.equal((await api(path, tokens.pilot)).version, version);
      if (process.env.SCREENSHOTS) {
        fs.mkdirSync("evidence/screens", { recursive: true });
        await p.screenshot({
          path: "evidence/screens/completion-mirror-grid.png",
          fullPage: true,
        });
        await q.screenshot({
          path: "evidence/screens/completion-publication-hearing.png",
          fullPage: true,
        });
      }
      fs.writeFileSync(
        "evidence/completion-hearing.json",
        JSON.stringify(
          {
            dive,
            version,
            release: pack.release,
            score: pack.score.total,
            verdict: pack.science.verdict,
            fitCount: pack.science.fits.length,
            independentBrowserProcesses: 2,
            extraReceiverBefore: before,
            extraReceiverAfter: after,
            observationsMatch: true,
          },
          null,
          2,
        ),
      );
    } finally {
      await a?.close();
      await b?.close();
      server.kill();
      fs.rmSync(dbFile, { force: true });
    }
  },
);
