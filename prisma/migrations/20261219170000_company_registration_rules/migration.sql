-- AlterTable
ALTER TABLE `Company` ADD COLUMN `businessType` VARCHAR(40) NULL,
    ADD COLUMN `foreignRegNo` VARCHAR(80) NULL,
    ADD COLUMN `llpin` VARCHAR(10) NULL,
    ADD COLUMN `pan` VARCHAR(10) NULL,
    ADD COLUMN `registrationNo` VARCHAR(80) NULL,
    ADD COLUMN `udyam` VARCHAR(20) NULL;

-- CreateTable
CREATE TABLE `PlatformSetting` (
    `key` VARCHAR(80) NOT NULL,
    `value` JSON NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,
    `updatedById` VARCHAR(191) NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Company_gstin_idx` ON `Company`(`gstin`);

-- CreateIndex
CREATE INDEX `Company_cin_idx` ON `Company`(`cin`);

-- CreateIndex
CREATE INDEX `Company_llpin_idx` ON `Company`(`llpin`);

-- CreateIndex
CREATE INDEX `Company_pan_idx` ON `Company`(`pan`);

-- CreateIndex
CREATE INDEX `Company_udyam_idx` ON `Company`(`udyam`);
