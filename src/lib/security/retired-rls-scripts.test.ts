// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const scripts = ["apply_rls_direct.js", "apply_rls_via_client.js", "apply_rls_policies.js", "fix_rls_policies.js"];
let folder: string, guard: string;
beforeAll(() => {
  folder = mkdtempSync(path.join(tmpdir(), "barber-retired-rls-"));
  guard = path.join(folder, "guard.cjs");
  writeFileSync(guard, `
    const fs = require('node:fs'), Module = require('node:module');
    const originalRead = fs.readFileSync, originalLoad = Module._load;
    fs.readFileSync = function(file, ...args) {
      if (/(^|[\\\\/])\\.env(?:[.\\\\/]|$)/.test(String(file))) throw new Error('ENV_READ_FORBIDDEN');
      return originalRead.call(this, file, ...args);
    };
    Module._load = function(name, ...args) {
      if (name === '@supabase/supabase-js') throw new Error('SDK_FORBIDDEN');
      return originalLoad.call(this, name, ...args);
    };
    globalThis.fetch = () => { throw new Error('NETWORK_FORBIDDEN'); };
  `);
});
afterAll(() => { if (guard) unlinkSync(guard); if (folder) rmdirSync(folder); });

it("refuses every legacy repair before loading credentials, an SDK or generating public policies", () => {
  for (const script of scripts) {
    const result = spawnSync(process.execPath, ["--require", guard, path.resolve("scripts", script)], { encoding: "utf8", timeout: 5000 });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Reparo legado desativado");
    expect(result.stderr).toContain("npm run local:migrate");
    expect(result.stderr).not.toMatch(/ENV_READ_FORBIDDEN|SDK_FORBIDDEN|NETWORK_FORBIDDEN/);
    expect(result.stdout).toBe("");
  }
});
it("does not execute maintenance or terminate the process when imported", () => {
  const source = scripts.map(script => `require(${JSON.stringify(path.resolve("scripts", script))})`).join(";");
  const result = spawnSync(process.execPath, ["--require", guard, "-e", source], { encoding: "utf8", timeout: 5000 });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("");
});
