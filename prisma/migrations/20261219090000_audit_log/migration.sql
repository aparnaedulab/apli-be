-- CreateTable
CREATE TABLE `AuditLog` (
    `id` VARCHAR(191) NOT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `kind` VARCHAR(20) NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `actorRole` VARCHAR(20) NULL,
    `actorName` VARCHAR(200) NULL,
    `actorEmail` VARCHAR(200) NULL,
    `tenantId` VARCHAR(191) NULL,
    `collegeId` VARCHAR(191) NULL,
    `companyId` VARCHAR(191) NULL,
    `method` VARCHAR(10) NOT NULL,
    `route` VARCHAR(300) NOT NULL,
    `path` VARCHAR(500) NOT NULL,
    `params` JSON NOT NULL,
    `fields` JSON NOT NULL,
    `subject` VARCHAR(200) NULL,
    `status` INTEGER NOT NULL,
    `ip` VARCHAR(64) NULL,
    `userAgent` VARCHAR(300) NULL,
    `durationMs` INTEGER NULL,

    INDEX `AuditLog_tenantId_at_idx`(`tenantId`, `at`),
    INDEX `AuditLog_actorId_at_idx`(`actorId`, `at`),
    INDEX `AuditLog_kind_at_idx`(`kind`, `at`),
    INDEX `AuditLog_at_idx`(`at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
