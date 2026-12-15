# 재고 관리

사진이나 직접 입력으로 재고를 적고 함께 보는 작은 웹앱. 정적 화면 1장 + Vercel 함수 3개 + Postgres.

- 내 PC 시험: `npm install` 뒤 `APP_PIN=1234 AI_MOCK=1 npm run dev`
- 환경변수: `APP_PIN`, `SESSION_SECRET`, `DATABASE_URL`, `ANTHROPIC_API_KEY`(없으면 사진은 보관만 하고 숫자는 직접 적음)
- 품목과 비밀번호는 저장소에 넣지 않는다.
