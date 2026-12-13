process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://grand:grand@localhost:5432/grand_test";
process.env.SESSION_SECRET ??= "test-secret-test-secret-test-secret-123456";
process.env.STORAGE_DRIVER = "local";
process.env.STORAGE_LOCAL_DIR ??= "./storage-test";
process.env.TZ = "Africa/Cairo";
