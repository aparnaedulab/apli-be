-- CreateTable
CREATE TABLE `Grievance` (
    `id` VARCHAR(191) NOT NULL,
    `number` INTEGER NOT NULL AUTO_INCREMENT,
    `raisedById` VARCHAR(191) NOT NULL,
    `side` ENUM('STUDENT', 'COMPANY', 'COLLEGE') NOT NULL,
    `collegeId` VARCHAR(191) NOT NULL,
    `tenantId` VARCHAR(191) NOT NULL,
    `companyId` VARCHAR(191) NULL,
    `category` ENUM('POSTING', 'APPLICATION', 'EVALUATION', 'CONDUCT', 'OTHER') NOT NULL,
    `subject` VARCHAR(200) NOT NULL,
    `description` TEXT NOT NULL,
    `reference` VARCHAR(200) NULL,
    `level` ENUM('COLLEGE', 'UNIVERSITY') NOT NULL,
    `status` ENUM('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED') NOT NULL DEFAULT 'OPEN',
    `respondBy` DATETIME(3) NOT NULL,
    `resolveBy` DATETIME(3) NOT NULL,
    `acknowledgedAt` DATETIME(3) NULL,
    `escalatedAt` DATETIME(3) NULL,
    `escalationReason` VARCHAR(300) NULL,
    `resolvedAt` DATETIME(3) NULL,
    `resolution` TEXT NULL,
    `closedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Grievance_number_key`(`number`),
    INDEX `Grievance_collegeId_level_status_idx`(`collegeId`, `level`, `status`),
    INDEX `Grievance_tenantId_level_status_idx`(`tenantId`, `level`, `status`),
    INDEX `Grievance_raisedById_idx`(`raisedById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `GrievanceMessage` (
    `id` VARCHAR(191) NOT NULL,
    `grievanceId` VARCHAR(191) NOT NULL,
    `authorId` VARCHAR(191) NULL,
    `by` VARCHAR(20) NOT NULL,
    `kind` VARCHAR(20) NOT NULL,
    `body` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `GrievanceMessage_grievanceId_createdAt_idx`(`grievanceId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Grievance` ADD CONSTRAINT `Grievance_raisedById_fkey` FOREIGN KEY (`raisedById`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Grievance` ADD CONSTRAINT `Grievance_collegeId_fkey` FOREIGN KEY (`collegeId`) REFERENCES `College`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `GrievanceMessage` ADD CONSTRAINT `GrievanceMessage_grievanceId_fkey` FOREIGN KEY (`grievanceId`) REFERENCES `Grievance`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `GrievanceMessage` ADD CONSTRAINT `GrievanceMessage_authorId_fkey` FOREIGN KEY (`authorId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
