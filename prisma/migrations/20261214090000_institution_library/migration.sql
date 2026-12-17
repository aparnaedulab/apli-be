-- Tests and courses belong to the platform or to one institution, never to a college.
-- No college-owned rows existed when this was written.

-- DropForeignKey
ALTER TABLE `BaselineTest` DROP FOREIGN KEY `BaselineTest_collegeId_fkey`;

-- DropForeignKey
ALTER TABLE `LearnCourse` DROP FOREIGN KEY `LearnCourse_collegeId_fkey`;

-- AlterTable
ALTER TABLE `BaselineTest` DROP COLUMN `collegeId`,
    ADD COLUMN `tenantId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `LearnCourse` DROP COLUMN `collegeId`,
    ADD COLUMN `tenantId` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `BaselineTest_tenantId_idx` ON `BaselineTest`(`tenantId`);

-- CreateIndex
CREATE INDEX `LearnCourse_tenantId_idx` ON `LearnCourse`(`tenantId`);

-- AddForeignKey
ALTER TABLE `BaselineTest` ADD CONSTRAINT `BaselineTest_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LearnCourse` ADD CONSTRAINT `LearnCourse_tenantId_fkey` FOREIGN KEY (`tenantId`) REFERENCES `Tenant`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

