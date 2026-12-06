process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.FINANCE_TEST_DATABASE === 'isolated'
  ? 'postgresql://finance_test@127.0.0.1:55486/postgres'
  : 'postgres://localhost/test';
process.env.JWT_SECRET = 'test_secret_at_least_32_characters_long!!';
