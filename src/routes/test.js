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

function startJob(method, url, requestCount) {
  const jobId = uuidv4();
  jobStore.set(jobId, { status: 'running', createdAt: Date.now() });

  k6Service
    .runTest(method, url, requestCount)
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
          requestCount,
        });
      } catch (_) {}
      jobStore.set(jobId, { status: 'error', error: err, aiAnalysis, createdAt: Date.now() });
    });

  return jobId;
}

// POST from manual mode
router.post('/run', (req, res) => {
  const { method, url, requestCount } = req.body;

  if (!method || !url || !url.trim()) {
    return res.render('index', {
      title: 'Dalgurum API Tester',
      error: 'HTTP 메서드와 URL을 모두 입력해주세요.',
    });
  }

  const count = parseInt(requestCount, 10);
  if (isNaN(count) || count < 1000 || count > 10000) {
    return res.render('index', {
      title: 'Dalgurum API Tester',
      error: '요청 수는 1,000 ~ 10,000 사이여야 합니다.',
    });
  }

  const jobId = startJob(method.toUpperCase(), url.trim(), count);
  res.render('running', { title: '테스트 실행 중', jobId, method, url: url.trim(), requestCount: count });
});

// POST from swagger endpoint selection
router.post('/run-selected', (req, res) => {
  let { selectedUrl, selectedMethod, requestCount } = req.body;

  if (!selectedUrl || !selectedMethod) {
    return res.redirect('/');
  }

  const count = parseInt(requestCount, 10);
  if (isNaN(count) || count < 1000 || count > 10000) {
    return res.redirect('/');
  }

  const jobId = startJob(selectedMethod.toUpperCase(), selectedUrl.trim(), count);
  res.render('running', {
    title: '테스트 실행 중',
    jobId,
    method: selectedMethod.toUpperCase(),
    url: selectedUrl.trim(),
    requestCount: count,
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
