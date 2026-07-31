const { exec } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const K6_TIMEOUT_MS = 300_000; // 5 minutes max for the k6 process

// Well-known k6 install paths per platform.
// On Windows, MSYS2/git-bash uses POSIX-style paths (/c/...) internally,
// so we add both styles to cover both git-bash and native Windows terminals.
const K6_FALLBACK_PATHS = process.platform === 'win32'
  ? ['/c/Program Files/k6', 'C:\\Program Files\\k6']
  : ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin'];

/**
 * Build an env object that ensures the k6 directory is on PATH.
 * Handles the case where Node is launched from git-bash whose PATH
 * hasn't picked up a freshly-installed k6 yet.
 */
function buildEnvWithK6() {
  const sep = process.platform === 'win32' ? ';' : ':';
  const extra = K6_FALLBACK_PATHS.join(sep);
  return {
    ...process.env,
    PATH: `${process.env.PATH}${sep}${extra}`,
  };
}

function buildK6Command(scriptPath) {
  if (process.env.K6_PATH) {
    return `"${process.env.K6_PATH}" run "${scriptPath}"`;
  }
  return `k6 run "${scriptPath}"`;
}

// Escapes a value so it can be safely embedded inside a single-quoted
// string literal in the generated k6 script.
function escapeForScript(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function generateScript(method, url, concurrentRequests, repeatCount, summaryPath, accessToken, extraHeaders = []) {
  const normalizedSummary = summaryPath.replace(/\\/g, '/');

  // k6 uses http.del for DELETE
  const k6Method = method.toLowerCase() === 'delete' ? 'del' : method.toLowerCase();

  let requestCode;
  if (['get', 'head'].includes(method.toLowerCase())) {
    requestCode = `const res = http.${k6Method}(TARGET_URL, params);`;
  } else {
    requestCode = `const res = http.${k6Method}(TARGET_URL, null, params);`;
  }

  const headerEntries = [`'Content-Type': 'application/json'`];
  if (accessToken) {
    const normalizedToken = accessToken.replace(/^bearer\s+/i, '');
    headerEntries.push(`'Authorization': 'Bearer ${escapeForScript(normalizedToken)}'`);
  }
  for (const { name, value } of extraHeaders) {
    headerEntries.push(`'${escapeForScript(name)}': '${escapeForScript(value)}'`);
  }

  return `
import http from 'k6/http';
import { check } from 'k6';

const TARGET_URL = '${url}';

export const options = {
  scenarios: {
    load_test: {
      executor: 'per-vu-iterations',
      vus: ${concurrentRequests},
      iterations: ${repeatCount},
      maxDuration: '280s',
    },
  },
};

export default function () {
  const params = {
    timeout: '120s',
    headers: { ${headerEntries.join(', ')} },
  };

  ${requestCode}

  check(res, {
    'status is 2xx': (r) => r.status >= 200 && r.status < 300,
  });
}

export function handleSummary(data) {
  return {
    '${normalizedSummary}': JSON.stringify(data),
  };
}
`.trim();
}

function runTest(method, url, concurrentRequests, repeatCount, accessToken, extraHeaders = []) {
  return new Promise((resolve, reject) => {
    const id = uuidv4();
    const scriptPath = path.join(os.tmpdir(), `dalgurum-script-${id}.js`);
    const summaryPath = path.join(os.tmpdir(), `dalgurum-summary-${id}.json`);

    const script = generateScript(method, url, concurrentRequests, repeatCount, summaryPath, accessToken, extraHeaders);
    fs.writeFileSync(scriptPath, script, 'utf8');

    const cmd = buildK6Command(scriptPath);
    const execEnv = buildEnvWithK6();

    exec(cmd, { timeout: K6_TIMEOUT_MS, maxBuffer: 20 * 1024 * 1024, env: execEnv }, (error, stdout, stderr) => {
      // Always clean up the script file
      try { fs.unlinkSync(scriptPath); } catch (_) {}

      const summaryExists = fs.existsSync(summaryPath);

      if (!summaryExists) {
        try { fs.unlinkSync(summaryPath); } catch (_) {}
        return reject({
          type: 'k6_error',
          message: error ? error.message : 'k6 실행 중 오류가 발생했습니다.',
          stdout,
          stderr,
        });
      }

      let summaryData;
      try {
        summaryData = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
      } catch (parseErr) {
        try { fs.unlinkSync(summaryPath); } catch (_) {}
        return reject({
          type: 'parse_error',
          message: `결과 파일 파싱 오류: ${parseErr.message}`,
          stdout,
          stderr,
        });
      }

      try { fs.unlinkSync(summaryPath); } catch (_) {}

      const metrics = summaryData.metrics || {};
      const duration = metrics.http_req_duration?.values || {};
      const failed = metrics.http_req_failed?.values || {};
      const reqs = metrics.http_reqs?.values || {};

      resolve({
        method,
        url,
        totalRequests: reqs.count || concurrentRequests * repeatCount,
        successRate: Math.round((1 - (failed.rate || 0)) * 10000) / 100,
        avgDuration: Math.round((duration.avg || 0) * 100) / 100,
        p95Duration: Math.round((duration['p(95)'] || 0) * 100) / 100,
        medDuration: Math.round((duration.med || 0) * 100) / 100,
        minDuration: Math.round((duration.min || 0) * 100) / 100,
        maxDuration: Math.round((duration.max || 0) * 100) / 100,
        stdout,
        stderr,
        hasErrors: (failed.rate || 0) > 0.1,
        errorRate: Math.round((failed.rate || 0) * 10000) / 100,
      });
    });
  });
}

module.exports = { runTest };
