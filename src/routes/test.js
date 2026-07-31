const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const k6Service = require('../services/k6Service');
const claudeService = require('../services/claudeService');

// In-memory job store
const jobStore = new Map();

// Clean up jobs older than 2 hours
setInterval(() => {
  const TWO_HOURS = 2 * 60 * 60 * 1000;
  const now = Date.now();
  for (const [key, val] of jobStore.entries()) {
    if (now - val.createdAt > TWO_HOURS) jobStore.delete(key);
  }
}, 30 * 60 * 1000);

// Reads up to 2 optional custom header name/value pairs from the request body.
function extractExtraHeaders(body) {
  const pairs = [];
  for (const i of [1, 2]) {
    const name = body[`extraHeaderName${i}`]?.trim();
    const value = body[`extraHeaderValue${i}`]?.trim();
    if (name && value) pairs.push({ name, value });
  }
  return pairs;
}

function startJob(method, url, concurrentRequests, repeatCount, accessToken, extraHeaders) {
  const jobId = uuidv4();
  jobStore.set(jobId, { status: 'running', createdAt: Date.now() });

  k6Service
    .runTest(method, url, concurrentRequests, repeatCount, accessToken, extraHeaders)
    .then(async (results) => {
      let aiAnalysis = null;
      // Ask Claude to analyze if error rate exceeds 10%
      if (results.hasErrors) {
        try {
          aiAnalysis = await claudeService.analyzeHighErrorRate({ results });
        } catch (_) {}
      }
      jobStore.set(jobId, { status: 'done', results, aiAnalysis, createdAt: Date.now() });
    })
    .catch(async (err) => {
      let aiAnalysis = null;
      try {
        aiAnalysis = await claudeService.analyzeTestError({
          error: err,
          method,
          url,
          concurrentRequests,
          repeatCount,
        });
      } catch (_) {}
      jobStore.set(jobId, { status: 'error', error: err, aiAnalysis, createdAt: Date.now() });
    });

  return jobId;
}

// POST from manual mode
router.post('/run', (req, res) => {
  const { method, url, concurrentRequests, repeatCount, accessToken } = req.body;

  if (!method || !url || !url.trim()) {
    return res.render('index', {
      title: 'Dalgurum API Tester',
      error: 'HTTP 메서드와 URL을 모두 입력해주세요.',
    });
  }

  const vus = parseInt(concurrentRequests, 10);
  if (isNaN(vus) || vus < 1 || vus > 1000) {
    return res.render('index', {
      title: 'Dalgurum API Tester',
      error: '동시에 보낼 요청 수는 1 ~ 1,000 사이여야 합니다.',
    });
  }

  const repeat = parseInt(repeatCount, 10);
  if (isNaN(repeat) || repeat < 1 || repeat > 50) {
    return res.render('index', {
      title: 'Dalgurum API Tester',
      error: '반복 횟수는 1 ~ 50 사이여야 합니다.',
    });
  }

  const jobId = startJob(
    method.toUpperCase(),
    url.trim(),
    vus,
    repeat,
    accessToken?.trim() || undefined,
    extractExtraHeaders(req.body)
  );
  res.render('running', {
    title: '테스트 실행 중',
    jobId,
    method,
    url: url.trim(),
    concurrentRequests: vus,
    repeatCount: repeat,
  });
});

// POST from swagger endpoint selection
router.post('/run-selected', (req, res) => {
  let { selectedUrl, selectedMethod, concurrentRequests, repeatCount, accessToken } = req.body;

  if (!selectedUrl || !selectedMethod) {
    return res.redirect('/');
  }

  const vus = parseInt(concurrentRequests, 10);
  if (isNaN(vus) || vus < 1 || vus > 1000) {
    return res.redirect('/');
  }

  const repeat = parseInt(repeatCount, 10);
  if (isNaN(repeat) || repeat < 1 || repeat > 50) {
    return res.redirect('/');
  }

  const jobId = startJob(
    selectedMethod.toUpperCase(),
    selectedUrl.trim(),
    vus,
    repeat,
    accessToken?.trim() || undefined,
    extractExtraHeaders(req.body)
  );
  res.render('running', {
    title: '테스트 실행 중',
    jobId,
    method: selectedMethod.toUpperCase(),
    url: selectedUrl.trim(),
    concurrentRequests: vus,
    repeatCount: repeat,
  });
});

// Polling endpoint
router.get('/status/:jobId', (req, res) => {
  const job = jobStore.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  res.json(job);
});

// Results page
router.get('/results/:jobId', (req, res) => {
  const job = jobStore.get(req.params.jobId);
  if (!job) return res.redirect('/');
  if (job.status === 'running') return res.redirect(`/test/running/${req.params.jobId}`);

  res.render('results', {
    title: '테스트 결과',
    job,
  });
});

module.exports = router;
