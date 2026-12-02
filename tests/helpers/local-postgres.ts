import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
const docker = "C:/Program Files/Docker/Docker/resources/bin/docker.exe";
const run = promisify(execFile);
export const sqlLiteral = (value: string) => "'" + value.replaceAll("'", "''") + "'";

export function localPostgres() {
  const endpoint = execFileSync(
    docker,
    ["context", "inspect", "desktop-linux", "--format", "{{.Endpoints.docker.Host}}"],
    { encoding: "utf8" },
  ).trim();
  if (endpoint !== "npipe:////./pipe/dockerDesktopLinuxEngine")
    throw new Error("O teste aceita somente o Docker Desktop local.");
  return async (sql: string) => {
    const { stdout } = await run(
      docker,
      [
        "--context",
        "desktop-linux",
        "exec",
        "supabase_db_barber-on-functional-local",
        "psql",
        "-U",
        "postgres",
        "-d",
        "postgres",
        "-qAt",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        "SET request.jwt.claim.role='service_role'; " + sql,
      ],
      { encoding: "utf8" },
    );
    return stdout.trim();
  };
}
