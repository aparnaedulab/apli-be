-- Who may write tests: the platform's library, a college's own, and who wrote each.

-- AlterTable
ALTER TABLE `BaselineTest` ADD COLUMN `collegeId` VARCHAR(191) NULL,
    ADD COLUMN `createdById` VARCHAR(191) NULL,
    ADD COLUMN `submittedAt` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `BaselineTest_collegeId_idx` ON `BaselineTest`(`collegeId`);

-- CreateIndex
CREATE INDEX `BaselineTest_createdById_idx` ON `BaselineTest`(`createdById`);

-- AddForeignKey
ALTER TABLE `BaselineTest` ADD CONSTRAINT `BaselineTest_collegeId_fkey` FOREIGN KEY (`collegeId`) REFERENCES `College`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BaselineTest` ADD CONSTRAINT `BaselineTest_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
