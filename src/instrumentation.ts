/**
 * Runs once when the server starts. It takes the day's backup, makes quitting take the Claude and Python child processes along, and
 * starts the in-app morning schedule (set JOB_SCHEDULER=0 to turn that off).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { installChildCleanup } = await import("./lib/children");
  installChildCleanup();
  try {
    const [{ dailyBackup }, { getDb }] = await Promise.all([import("./lib/backup"), import("./lib/db")]);
    dailyBackup(getDb());
  } catch (err) {
    console.error("Daily backup failed:", (err as Error).message);
  }
  if (process.env.JOB_SCHEDULER === "0") return;
  const { startScheduler } = await import("./lib/scheduler");
  startScheduler();
}
