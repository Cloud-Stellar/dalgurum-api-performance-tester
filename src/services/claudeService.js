const Anthropic = require('@anthropic-ai/sdk');

let client = null;

function getClient() {
  if (!client) {
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new Error('ANTHROPIC_API_KEY가 .env 파일에 설정되지 않았습니다.');
    }
    client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
  return client;
}

async function analyzeTestError({ error, method, url, concurrentRequests, repeatCount }) {
  const anthropic = getClient();

  const prompt = `당신은 k6 부하 테스트 전문가입니다. 아래 테스트 실패 상황을 분석해주세요.

## 테스트 설정
- 엔드포인트: ${method} ${url}
- 동시 접속자 수: ${concurrentRequests}명 / 반복 횟수: ${repeatCount}회 (총 ${(concurrentRequests * repeatCount).toLocaleString()}건)

## 오류 정보
- 오류 유형: ${error.type || 'unknown'}
- 오류 메시지: ${error.message || ''}
${error.stderr ? `- k6 stderr:\n\`\`\`\n${error.stderr.slice(0, 2000)}\n\`\`\`` : ''}
${error.stdout ? `- k6 stdout:\n\`\`\`\n${error.stdout.slice(0, 1000)}\n\`\`\`` : ''}

## 요청사항
다음 세 가지를 간결하고 명확하게 한국어로 작성해주세요:
1. **원인 분석**: 이 오류가 왜 발생했는지
2. **해결 방법**: 구체적인 조치 사항
3. **예방 방법**: 향후 유사 문제를 피하는 방법`;

  const message = await anthropic.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 1024,
    messages: [{ role: 'user', content: prompt }],
  });

  return message.content[0].text;
}

async function analyzeHighErrorRate({ results }) {
  const anthropic = getClient();

  const prompt = `당신은 k6 부하 테스트 및 API 성능 전문가입니다. 아래 부하 테스트 결과를 분석해주세요.

## 테스트 결과
- 엔드포인트: ${results.method} ${results.url}
- 총 요청 수: ${results.totalRequests.toLocaleString()}건
- 성공률: ${results.successRate}%
- 에러율: ${results.errorRate}%
- 평균 응답 시간: ${results.avgDuration}ms
- P95 응답 시간: ${results.p95Duration}ms
- 중간값(P50): ${results.medDuration}ms

## 요청사항
에러율이 높고 응답 시간이 느린 이유와 개선 방법을 한국어로 분석해주세요:
1. **성능 병목 원인**: 왜 응답이 느리거나 에러가 많이 발생했는지
2. **서버 개선 방법**: API 서버 측에서 취할 수 있는 조치
3. **테스트 조정 제안**: 요청 수나 방법을 조정할 필요가 있다면`;

  const message = await anthropic.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 1024,
    messages: [{ role: 'user', content: prompt }],
  });

  return message.content[0].text;
}

module.exports = { analyzeTestError, analyzeHighErrorRate };
