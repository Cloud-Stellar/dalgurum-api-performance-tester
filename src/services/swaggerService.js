const axios = require('axios');
const yaml = require('js-yaml');

const HTTP_METHODS = ['get', 'post', 'put', 'delete', 'patch', 'head', 'options'];

// Common swagger JSON doc paths to try when the given URL doesn't work directly
const FALLBACK_PATHS = [
  '/v3/api-docs',
  '/v2/api-docs',
  '/swagger.json',
  '/openapi.json',
  '/api-docs',
  '/swagger/v1/swagger.json',
  '/api/swagger.json',
];

async function fetchRaw(url) {
  const response = await axios.get(url, {
    timeout: 15000,
    headers: { Accept: 'application/json, application/yaml, text/yaml, */*' },
    // Return raw text so we can parse JSON or YAML ourselves
    responseType: 'text',
    validateStatus: (s) => s < 400,
  });
  return { data: response.data, contentType: response.headers['content-type'] || '' };
}

function parseSpec(raw, contentType) {
  // Try JSON first
  if (typeof raw === 'object') return raw; // axios already parsed it

  try {
    return JSON.parse(raw);
  } catch (_) {}

  // Try YAML
  try {
    const parsed = yaml.load(raw);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch (_) {}

  return null;
}

function isHtml(raw, contentType) {
  if (contentType.includes('text/html')) return true;
  if (typeof raw === 'string' && raw.trimStart().startsWith('<')) return true;
  return false;
}

async function fetchAndParse(swaggerUrl) {
  let spec = null;
  let usedUrl = swaggerUrl;

  // First attempt: the URL the user provided
  try {
    const { data, contentType } = await fetchRaw(swaggerUrl);

    if (!isHtml(data, contentType)) {
      spec = parseSpec(data, contentType);
    }
  } catch (err) {
    throw new Error(`Swagger URL에 접근할 수 없습니다: ${err.message}`);
  }

  // If spec has no paths, try common fallback paths derived from the base origin
  if (!spec || !spec.paths) {
    let origin;
    try {
      const u = new URL(swaggerUrl);
      origin = `${u.protocol}//${u.host}`;
    } catch (_) {
      origin = null;
    }

    if (origin) {
      for (const fp of FALLBACK_PATHS) {
        try {
          const { data, contentType } = await fetchRaw(`${origin}${fp}`);
          if (!isHtml(data, contentType)) {
            const candidate = parseSpec(data, contentType);
            if (candidate && candidate.paths) {
              spec = candidate;
              usedUrl = `${origin}${fp}`;
              break;
            }
          }
        } catch (_) {
          // ignore and try next
        }
      }
    }
  }

  if (!spec) {
    throw new Error(
      'Swagger / OpenAPI 문서를 파싱할 수 없습니다. ' +
      'URL이 JSON 또는 YAML 형식의 API 문서를 반환하는지 확인해주세요.'
    );
  }

  if (!spec.paths) {
    throw new Error(
      `유효한 Swagger / OpenAPI 문서가 아닙니다 (paths 필드 없음).\n` +
      `입력한 URL이 Swagger UI 페이지가 아닌 API 문서(JSON/YAML) 경로인지 확인해주세요.\n` +
      `예시: /v3/api-docs, /swagger.json, /v2/api-docs`
    );
  }

  // Resolve base URL
  let baseUrl = '';
  if (spec.servers && spec.servers.length > 0) {
    baseUrl = spec.servers[0].url.replace(/\/$/, '');
  } else if (spec.host) {
    const scheme = (spec.schemes && spec.schemes[0]) || 'https';
    const basePath = (spec.basePath || '').replace(/\/$/, '');
    baseUrl = `${scheme}://${spec.host}${basePath}`;
  } else {
    try {
      const u = new URL(usedUrl);
      baseUrl = `${u.protocol}//${u.host}`;
    } catch (_) {}
  }

  const endpoints = [];
  for (const [path, pathItem] of Object.entries(spec.paths)) {
    for (const method of HTTP_METHODS) {
      if (pathItem[method]) {
        const op = pathItem[method];
        endpoints.push({
          method: method.toUpperCase(),
          path,
          summary: op.summary || op.description || '',
          operationId: op.operationId || '',
          fullUrl: buildFullUrl(baseUrl, path),
        });
      }
    }
  }

  return {
    title: spec.info?.title || 'API',
    version: spec.info?.version || '',
    baseUrl,
    endpoints,
    resolvedUrl: usedUrl,
  };
}

function buildFullUrl(baseUrl, path) {
  const resolvedPath = path.replace(/\{[^}]+\}/g, '1');
  return `${baseUrl}${resolvedPath}`;
}

module.exports = { fetchAndParse };
