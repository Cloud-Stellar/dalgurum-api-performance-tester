const express = require('express');
const router = express.Router();

router.get('/', (req, res) => {
  res.render('index', { title: 'Dalgurum API Tester' });
});

module.exports = router;
