import * as path from 'path';
import * as os from 'os';
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { PAD_LABEL } from '../lib/cli-utils';
import { getMcpConfigProblem, installedMcpConfigs } from '../lib/mcp-config';
import { getUpdateStatus } from '../lib/update-check';
import { loadConfig } from '@dokkimi/config';
import { getServiceStatus } from '@dokkimi/service-manager';
import { trackEvent } from '@dokkimi/telemetry';
import {
  execSilent,
  isCommandAvailable,
  getDiskSpaceAvailable,
} from '@dokkimi/platform';

// The same as "engines" in scripts/publish-package.json
const MIN_NODE_MAJOR = 22;

interface Check {
  name: string;
  pass: boolean;
  warning?: boolean;
  detail: string;
  fix?: string;
}

function checkDocker(): Check {
  try {
    execSilent('docker info', { timeout: 10000 });
    return { name: 'Docker', pass: true, detail: 'running' };
  } catch {
    if (isCommandAvailable('docker')) {
      return {
        name: 'Docker',
        pass: false,
        detail: 'installed but not running',
        fix: 'Start Docker Desktop',
      };
    }
    return {
      name: 'Docker',
      pass: false,
      detail: 'not installed',
      fix: 'Install Docker Desktop: https://docs.docker.com/get-docker/',
    };
  }
}

function checkDockerMemory(): Check {
  try {
    const output = execSilent('docker system info --format "{{.MemTotal}}"', {
      timeout: 10000,
    });
    const bytes = parseInt(output, 10);
    if (isNaN(bytes)) {
      return { name: 'Docker Memory', pass: true, detail: 'unable to detect' };
    }
    const gb = bytes / (1024 * 1024 * 1024);
    const rounded = Math.round(gb * 10) / 10;
    if (gb < 4) {
      return {
        name: 'Docker Memory',
        pass: false,
        detail: `${rounded} GB allocated`,
        fix: 'Docker Desktop → Settings → Resources → set Memory to at least 4 GB (6+ GB recommended)',
      };
    }
    return {
      name: 'Docker Memory',
      pass: true,
      detail: `${rounded} GB allocated`,
    };
  } catch {
    return { name: 'Docker Memory', pass: true, detail: 'unable to detect' };
  }
}

function checkDockerVersion(): Check {
  try {
    const output = execSilent('docker version --format "{{.Server.Version}}"', {
      timeout: 5000,
    });
    const version = output.trim().replace(/"/g, '');
    const major = parseInt(version.split('.')[0], 10);
    if (!isNaN(major) && major < 20) {
      return {
        name: 'Docker Version',
        pass: false,
        detail: `v${version} (minimum 20.10+)`,
        fix: 'Update Docker Desktop to the latest version',
      };
    }
    return { name: 'Docker Version', pass: true, detail: `v${version}` };
  } catch {
    return {
      name: 'Docker Version',
      pass: true,
      detail: 'unable to detect',
    };
  }
}

function checkDiskSpace(): Check {
  const gb = getDiskSpaceAvailable();
  if (gb === null) {
    return { name: 'Disk Space', pass: true, detail: 'unable to detect' };
  }
  const rounded = Math.round(gb * 10) / 10;
  const label = gb >= 1024 ? `${(gb / 1024).toFixed(1)} TB` : `${rounded} GB`;
  if (gb < 5) {
    return {
      name: 'Disk Space',
      pass: false,
      detail: `${label} available`,
      fix: 'Dokkimi needs space for Docker images and run storage. Free up at least 5 GB.',
    };
  }
  return { name: 'Disk Space', pass: true, detail: `${label} available` };
}

/**
 * Validates the local Dokkimi SQLite database by inspecting the on-disk file
 * directly — no SQLite dependency needed. We check:
 *
 *   1. The file is non-empty and begins with the SQLite magic ("SQLite format 3").
 *   2. The sqlite_master schema page (first ~128 KB covers it comfortably)
 *      contains at least one core Dokkimi table definition. If none of the
 *      app tables exist, migrations never ran — the exact failure mode we
 *      keep hitting.
 *
 * We deliberately don't check for `_prisma_migrations`: with Prisma's driver
 * adapters it isn't always present on SQLite, so the core app tables are a
 * more reliable signal.
 *
 * A missing file is fine — it'll be created on first `dokkimi run`.
 */
function checkDatabase(): Check {
  const dbPath = path.join(os.homedir(), '.dokkimi', 'dokkimi.db');
  if (!existsSync(dbPath)) {
    return {
      name: 'Database',
      pass: true,
      detail: 'not yet initialized (created on first run)',
    };
  }
  try {
    const size = statSync(dbPath).size;
    if (size === 0) {
      return {
        name: 'Database',
        pass: false,
        detail: `${dbPath} is empty — migrations never ran`,
        fix: `rm ${dbPath} && dokkimi run`,
      };
    }
    const buf = readFileSync(dbPath).subarray(0, Math.min(size, 128 * 1024));
    if (!buf.subarray(0, 15).toString('ascii').startsWith('SQLite format 3')) {
      return {
        name: 'Database',
        pass: false,
        detail: `${dbPath} is not a valid SQLite file`,
        fix: `rm ${dbPath} && dokkimi run`,
      };
    }
    // Any of these core tables existing means the schema has been applied.
    const coreTables = ['runs', 'namespace_instances', 'instance_items'];
    const hasAnyTable = coreTables.some((t) => buf.includes(Buffer.from(t)));
    if (!hasAnyTable) {
      return {
        name: 'Database',
        pass: false,
        detail: `${dbPath} exists but has no Dokkimi tables`,
        fix: `rm ${dbPath} && dokkimi run`,
      };
    }
    const sizeLabel = formatSize(size);
    const mb = size / (1024 * 1024);
    const large = mb > 500;
    return {
      name: 'Database',
      pass: !large,
      warning: large,
      detail: large
        ? `initialized (${sizeLabel}) — consider running \`dokkimi clean\` or reducing maxRunHistory`
        : `initialized (${sizeLabel})`,
      fix: large ? 'dokkimi clean --all' : undefined,
    };
  } catch (err) {
    return {
      name: 'Database',
      pass: true,
      detail: `unable to check (${err instanceof Error ? err.message : 'unknown error'})`,
    };
  }
}

function dirSizeBytes(dir: string): number {
  let total = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        total += dirSizeBytes(full);
      } else {
        try {
          total += statSync(full).size;
        } catch {}
      }
    }
  } catch {}
  return total;
}

function formatSize(bytes: number): string {
  const kb = Math.round(bytes / 1024);
  return kb < 1024 ? `${kb} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

/**
 * logs.db: the logs Control Tower stores, apart from run state. Created on
 * the first run; with its write-ahead log, it can grow large between runs.
 */
function checkLogDatabase(): Check {
  const dbPath = path.join(os.homedir(), '.dokkimi', 'logs.db');
  if (!existsSync(dbPath)) {
    return {
      name: 'Log Database',
      pass: true,
      detail: 'not yet created (created on first run)',
    };
  }
  let size = 0;
  for (const f of [dbPath, `${dbPath}-wal`]) {
    try {
      size += statSync(f).size;
    } catch {}
  }
  const large = size / (1024 * 1024) > 1024;
  return {
    name: 'Log Database',
    pass: !large,
    warning: large,
    detail: large
      ? `${formatSize(size)} — consider running \`dokkimi clean\` or reducing maxRunHistory`
      : formatSize(size),
    fix: large ? 'dokkimi clean --all' : undefined,
  };
}

function checkRunStorage(): Check {
  const runsDir = path.join(os.homedir(), '.dokkimi', 'runs');
  if (!existsSync(runsDir)) {
    return {
      name: 'Run Storage',
      pass: true,
      detail: 'no runs stored yet',
    };
  }
  const size = dirSizeBytes(runsDir);
  const mb = size / (1024 * 1024);
  const sizeLabel = formatSize(size);
  const large = mb > 500;
  return {
    name: 'Run Storage',
    pass: !large,
    warning: large,
    detail: large
      ? `${sizeLabel} — consider running \`dokkimi clean\` or reducing maxRunHistory`
      : sizeLabel,
    fix: large ? 'dokkimi clean --all' : undefined,
  };
}

function checkMcpConfig(): Check {
  const installed = installedMcpConfigs();
  if (installed.length === 0) {
    return {
      name: 'MCP Config',
      pass: true,
      detail: 'no supported AI tools found',
    };
  }
  const problems = installed.map(getMcpConfigProblem).filter((p) => p !== null);
  if (problems.length === 0) {
    return { name: 'MCP Config', pass: true, detail: 'registered' };
  }
  return {
    name: 'MCP Config',
    pass: false,
    warning: true,
    detail: problems.join('; '),
    fix: 'Fix the file, then run any dokkimi command to register, or add a "dokkimi" MCP server that runs `dokkimi mcp` manually',
  };
}

async function checkDokkimiServices(): Promise<Check> {
  try {
    const config = loadConfig();
    const serviceStatus = await getServiceStatus(config);

    if (serviceStatus.healthy) {
      return { name: 'Dokkimi Services', pass: true, detail: 'all healthy' };
    }
    return {
      name: 'Dokkimi Services',
      pass: true,
      detail: 'not started (will start on next dokkimi run)',
    };
  } catch {
    return {
      name: 'Dokkimi Services',
      pass: true,
      detail: 'not started (will start on next dokkimi run)',
    };
  }
}

export async function doctor(args: string[]): Promise<void> {
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: dokkimi doctor [options]');
    console.log('');
    console.log(
      'Run pre-flight checks to verify your environment is ready for Dokkimi.',
    );
    console.log('');
    console.log('Options:');
    console.log('  --json         Output results as JSON');
    console.log('  --help, -h     Show this help message');
    process.exit(0);
  }

  const jsonMode = args.includes('--json');

  const checks: Check[] = [];

  // CLI version (force a registry check — doctor is a diagnostic)
  const update = await getUpdateStatus({ forceFetch: true });
  checks.push({
    name: 'CLI Version',
    pass: !update.updateAvailable,
    warning: update.updateAvailable,
    detail: update.updateAvailable
      ? `v${update.currentVersion} — v${update.latestVersion} is available`
      : `v${update.currentVersion}`,
    fix: update.updateAvailable
      ? `${update.updateCommand} — release notes: ${update.releaseNotesUrl}`
      : undefined,
  });

  // Node.js: the minimum in the package's "engines"
  const nodeVersion = process.version;
  const nodeMajor = parseInt(nodeVersion.slice(1), 10);
  const ok = nodeMajor >= MIN_NODE_MAJOR;
  checks.push({
    name: 'Node.js',
    pass: ok,
    detail: ok ? nodeVersion : `${nodeVersion} (requires >= ${MIN_NODE_MAJOR})`,
    fix: ok
      ? undefined
      : `Install Node.js ${MIN_NODE_MAJOR}+: https://nodejs.org/`,
  });

  // Docker
  const dockerCheck = checkDocker();
  checks.push(dockerCheck);

  if (dockerCheck.pass) {
    checks.push(checkDockerMemory());
    checks.push(checkDockerVersion());
  }

  // Disk space
  checks.push(checkDiskSpace());

  // Dokkimi database (schema + migration state)
  checks.push(checkDatabase());

  // Stored logs (~/.dokkimi/logs.db)
  checks.push(checkLogDatabase());

  // Run storage (~/.dokkimi/runs/)
  checks.push(checkRunStorage());

  // Dokkimi services
  checks.push(await checkDokkimiServices());

  // MCP registration in AI tool configs (warning only)
  checks.push(checkMcpConfig());

  // .dokkimi/ in CWD (warning only)
  const dokkimiDir = path.join(process.cwd(), '.dokkimi');
  const hasDokkimi = existsSync(dokkimiDir);
  checks.push({
    name: '.dokkimi/',
    pass: hasDokkimi,
    warning: !hasDokkimi,
    detail: hasDokkimi
      ? 'found in current directory'
      : 'not found in current directory',
    fix: hasDokkimi ? undefined : "Run 'dokkimi init' to scaffold one",
  });

  const failures = checks.filter((c) => !c.pass && !c.warning).length;
  const warnings = checks.filter((c) => !c.pass && c.warning).length;

  // JSON output mode
  if (jsonMode) {
    const jsonChecks = checks.map((c) => ({
      name: c.name,
      passed: c.pass,
      ...(c.warning ? { warning: true } : {}),
      detail: c.detail,
      ...(c.fix ? { fix: c.fix } : {}),
    }));
    const failed = jsonChecks.filter((c) => !c.passed && !c.warning);
    console.log(
      JSON.stringify({
        passed: failures === 0,
        checks: jsonChecks,
        ...(failed.length > 0 ? { failed } : {}),
      }),
    );

    trackEvent('cli_doctor_result', {
      passed: failures === 0,
      failure_count: failures,
      warning_count: warnings,
      checks: buildTelemetryMap(checks),
    });

    if (failures > 0) {
      process.exit(1);
    }
    return;
  }

  // Formatted output
  console.log('');
  console.log('Dokkimi Doctor');
  console.log('══════════════');
  console.log('');

  for (const check of checks) {
    if (check.pass) {
      console.log(
        `  \x1b[32m✓\x1b[0m ${check.name.padEnd(PAD_LABEL)} ${check.detail}`,
      );
    } else {
      if (check.warning) {
        console.log(
          `  \x1b[33m○\x1b[0m ${check.name.padEnd(PAD_LABEL)} ${check.detail}`,
        );
      } else {
        console.log(
          `  \x1b[31m✗\x1b[0m ${check.name.padEnd(PAD_LABEL)} ${check.detail}`,
        );
      }
      if (check.fix) {
        console.log(`${''.padEnd(4 + PAD_LABEL)}\x1b[90m↳ ${check.fix}\x1b[0m`);
      }
    }
  }

  console.log('');
  if (failures === 0 && warnings === 0) {
    console.log('\x1b[32mAll checks passed!\x1b[0m');
  } else if (failures === 0) {
    console.log(
      `\x1b[32mAll critical checks passed.\x1b[0m ${warnings} warning${warnings === 1 ? '' : 's'}.`,
    );
  } else {
    console.log(
      `\x1b[31m${failures} check${failures === 1 ? '' : 's'} failed.\x1b[0m Fix the issues above before running Dokkimi.`,
    );
  }
  console.log('');

  trackEvent('cli_doctor_result', {
    passed: failures === 0,
    failure_count: failures,
    warning_count: warnings,
    checks: buildTelemetryMap(checks),
  });

  if (failures > 0) {
    process.exit(1);
  }
}

function buildTelemetryMap(checks: Check[]): Record<string, boolean | string> {
  const result: Record<string, boolean | string> = {};
  for (const check of checks) {
    const key = check.name.toLowerCase().replace(/[^a-z0-9]/g, '_');
    result[key] = check.pass;
  }
  return result;
}
