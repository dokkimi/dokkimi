-- Logs are written by Control Tower's log worker, which deletes them with their run
-- DropForeignKey
ALTER TABLE "http_logs" DROP CONSTRAINT "http_logs_instanceId_fkey";

-- DropForeignKey
ALTER TABLE "console_logs" DROP CONSTRAINT "console_logs_instanceId_fkey";

-- DropForeignKey
ALTER TABLE "database_logs" DROP CONSTRAINT "database_logs_instanceId_fkey";

-- DropForeignKey
ALTER TABLE "message_logs" DROP CONSTRAINT "message_logs_instanceId_fkey";

-- DropForeignKey
ALTER TABLE "test_execution_logs" DROP CONSTRAINT "test_execution_logs_instanceId_fkey";

-- CreateTable
CREATE TABLE "log_drops" (
    "instanceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "log_drops_pkey" PRIMARY KEY ("instanceId","kind")
);

