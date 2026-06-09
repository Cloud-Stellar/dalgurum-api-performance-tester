require('dotenv').config();
const express = require('express');
const expressLayouts = require('express-ejs-layouts');
const path = require('path');
const { exec } = require('child_process');

const app = express();
const PORT = process.env.PORT || 3000;

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(expressLayouts);
app.set('layout', 'layout');

// Middleware
app.use(express.urlencoded({ extended: true, limit: '5mb' }));
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// Routes
app.use('/', require('./routes/index'));
app.use('/swagger', require('./routes/swagger'));
app.use('/test', require('./routes/test'));

// 404 handler
app.use((req, res) => {
  res.status(404).render('index', {
    title: 'Dalgurum API Tester',
    error: '페이지를 찾을 수 없습니다.',
  });
});

// Error handler
app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).render('index', {
    title: 'Dalgurum API Tester',
    error: '서버 오류가 발생했습니다.',
  });
});

// Check k6 installation (inject fallback PATH for git-bash / fresh installs)
const k6FallbackPaths = process.platform === 'win32'
  ? ['/c/Program Files/k6', 'C:\\Program Files\\k6']
  : ['/usr/local/bin', '/opt/homebrew/bin'];
const k6CheckEnv = {
  ...process.env,
  PATH: `${process.env.PATH}${process.platform === 'win32' ? ';' : ':'}${k6FallbackPaths.join(process.platform === 'win32' ? ';' : ':')}`,
};
exec('k6 version', { env: k6CheckEnv }, (err, stdout) => {
  if (err) {
    console.warn('\n[경고] k6가 설치되지 않았거나 PATH에 없습니다.');
    console.warn('       k6를 설치하세요: https://k6.io/docs/get-started/installation/');
    console.warn('       Windows: winget install k6\n');
  } else {
    console.log(`[k6] ${stdout.trim()}`);
  }
});

// Check API key
if (!process.env.ANTHROPIC_API_KEY) {
  console.warn('[경고] ANTHROPIC_API_KEY가 설정되지 않았습니다. .env 파일을 확인하세요.');
}

app.listen(PORT, () => {
  console.log(`\nDalgurum API Tester 실행 중: http://localhost:${PORT}\n`);
});
