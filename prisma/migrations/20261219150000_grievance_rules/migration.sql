-- AlterTable
ALTER TABLE `Tenant` ADD COLUMN `grievanceAutoCloseDays` INTEGER NOT NULL DEFAULT 7,
    ADD COLUMN `grievanceCollegeDays` INTEGER NOT NULL DEFAULT 7,
    ADD COLUMN `grievanceRespondDays` INTEGER NOT NULL DEFAULT 2,
    ADD COLUMN `grievanceUniversityDays` INTEGER NOT NULL DEFAULT 15;
