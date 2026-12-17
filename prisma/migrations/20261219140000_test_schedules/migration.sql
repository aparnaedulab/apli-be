-- CreateTable
CREATE TABLE `TestSchedule` (
    `id` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `testId` VARCHAR(191) NOT NULL,
    `batchId` VARCHAR(191) NOT NULL,
    `opensAt` DATETIME(3) NOT NULL,
    `closesAt` DATETIME(3) NOT NULL,
    `note` VARCHAR(500) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TestSchedule_tenantId_closesAt_idx`(`tenantId`, `closesAt`),
    INDEX `TestSchedule_batchId_idx`(`batchId`),
    UNIQUE INDEX `TestSchedule_testId_batchId_key`(`testId`, `batchId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `TestSchedule` ADD CONSTRAINT `TestSchedule_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TestSchedule` ADD CONSTRAINT `TestSchedule_testId_fkey` FOREIGN KEY (`testId`) REFERENCES `BaselineTest`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TestSchedule` ADD CONSTRAINT `TestSchedule_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `Batch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TestSchedule` ADD CONSTRAINT `TestSchedule_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
