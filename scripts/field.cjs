const { field, request, login } = require("./rehearsal.cjs");
const fs = require("node:fs");
const name = process.argv[3] || "drift-" + Date.now();
if (!/^[a-z0-9-]{1,40}$/.test(name)) throw Error("Invalid dive name");
field(
  JSON.parse(fs.readFileSync(process.argv[2] || "data/drift.json")),
  name,
).then(async () => {
  const pack = await request(
    "api/dive/" + name + "/package",
    await login("scientist"),
  );
  fs.mkdirSync("exports", { recursive: true });
  fs.writeFileSync("exports/" + name + ".json", JSON.stringify(pack, null, 2));
  console.log(
    "exports/" + name + ".json",
    pack.score.total,
    pack.science.verdict,
  );
});
