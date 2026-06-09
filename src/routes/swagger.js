const express = require('express');
const router = express.Router();
const swaggerService = require('../services/swaggerService');

// In-memory store for swagger analysis results (keyed by UUID)
const swaggerStore = new Map();

// Clean up entries older than 1 hour
setInterval(() => {
  const ONE_HOUR = 60 * 60 * 1000;
  const now = Date.now();
  for (const [key, val] of swaggerStore.entries()) {
    if (now - val.createdAt > ONE_HOUR) swaggerStore.delete(key);
  }
}, 15 * 60 * 1000);

router.post('/analyze', async (req, res) => {
  const { swaggerUrl } = req.body;

  if (!swaggerUrl || !swaggerUrl.trim()) {
    return res.render('index', {
      title: 'Dalgurum API Tester',
      error: 'Swagger URL을 입력해주세요.',
    });
  }

  try {
    const parsed = await swaggerService.fetchAndParse(swaggerUrl.trim());

    if (parsed.endpoints.length === 0) {
      return res.render('index', {
        title: 'Dalgurum API Tester',
        error: '엔드포인트를 찾을 수 없습니다. Swagger 문서를 확인해주세요.',
      });
    }

    const { v4: uuidv4 } = require('uuid');
    const storeId = uuidv4();
    swaggerStore.set(storeId, { ...parsed, createdAt: Date.now() });

    res.redirect(`/swagger/endpoints?id=${storeId}`);
  } catch (err) {
    res.render('index', {
      title: 'Dalgurum API Tester',
      error: err.message,
    });
  }
});

router.get('/endpoints', (req, res) => {
  const { id } = req.query;
  const data = swaggerStore.get(id);

  if (!data) {
    return res.redirect('/');
  }

  res.render('endpoints', {
    title: `${data.title} — 엔드포인트 선택`,
    storeId: id,
    apiTitle: data.title,
    apiVersion: data.version,
    baseUrl: data.baseUrl,
    endpoints: data.endpoints,
  });
});

module.exports = router;
