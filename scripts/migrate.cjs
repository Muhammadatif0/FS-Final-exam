const { db } = require("../dist/store");
db.initialize().then(async () => {
  const done = await db.runMigrations({ transaction: "all" });
  console.log(
    "Applied:",
    done.map((m) => m.name),
  );
  await db.destroy();
});
