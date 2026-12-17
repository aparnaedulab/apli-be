-- What a student's screen notes while they answer any test: time per question, changes, skips, time away.

-- CreateTable
CREATE TABLE `TestTrace` (
    `id` VARCHAR(191) NOT NULL,
    `candidateId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(12) NOT NULL,
    `testId` VARCHAR(100) NOT NULL,
    `attemptId` VARCHAR(100) NOT NULL,
    `questions` JSON NOT NULL,
    `totalMs` INTEGER NOT NULL,
    `awayCount` INTEGER NOT NULL DEFAULT 0,
    `awayMs` INTEGER NOT NULL DEFAULT 0,
    `endedBy` VARCHAR(10) NOT NULL DEFAULT 'SUBMIT',
    `score` INTEGER NOT NULL,
    `total` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TestTrace_kind_testId_idx`(`kind`, `testId`),
    INDEX `TestTrace_candidateId_createdAt_idx`(`candidateId`, `createdAt`),
    UNIQUE INDEX `TestTrace_kind_attemptId_key`(`kind`, `attemptId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `TestTrace` ADD CONSTRAINT `TestTrace_candidateId_fkey` FOREIGN KEY (`candidateId`) REFERENCES `Candidate`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

