// A factory process of its own for #1732's restart scenarios, so a restart loses what the process held in memory and a
// stop cuts it off as a real one does. `node factory-process.ts '{"url","blob","now","hold"}'` checks once whether a
// backup is due at `now`. With `hold` it stops partway through writing one, says so, and waits to be killed.
import { backUpIfDue } from "../../../src/backup/backup.ts";
import { createPool } from "../../../src/store/db.ts";
import { heldFile } from "../../support/backup-files.ts";

const a = JSON.parse(process.argv[2]!) as { url: string; blob: string; now: string; hold: boolean };
const pool = createPool(a.url);
// Keeps the process running while its backup is held, until the scenario kills it.
process.on("message", () => {});
const file = a.hold ? heldFile() : undefined;
void file?.partway.then(() => process.send!("partway"));
await backUpIfDue({ pool, blob: a.blob, now: () => new Date(a.now), ...(file ? { createFile: file.createFile } : {}) });
await pool.end();
process.disconnect?.();
