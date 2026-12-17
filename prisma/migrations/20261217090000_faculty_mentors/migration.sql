-- AlterTable
ALTER TABLE `Internship` ADD COLUMN `facultyMentorId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `InternshipLog` ADD COLUMN `daysPresent` INTEGER NULL;

-- CreateTable
CREATE TABLE `InternshipMilestone` (
    `id` VARCHAR(191) NOT NULL,
    `internshipId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `dueDate` DATETIME(3) NOT NULL,
    `submittedAt` DATETIME(3) NULL,
    `submissionNote` TEXT NULL,
    `acceptedAt` DATETIME(3) NULL,
    `feedback` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `InternshipMilestone_internshipId_dueDate_idx`(`internshipId`, `dueDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `InternshipEvaluation` (
    `id` VARCHAR(191) NOT NULL,
    `internshipId` VARCHAR(191) NOT NULL,
    `evaluatorId` VARCHAR(191) NOT NULL,
    `scores` JSON NOT NULL,
    `overall` INTEGER NOT NULL,
    `note` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `InternshipEvaluation_internshipId_createdAt_idx`(`internshipId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Internship_facultyMentorId_idx` ON `Internship`(`facultyMentorId`);

-- AddForeignKey
ALTER TABLE `Internship` ADD CONSTRAINT `Internship_facultyMentorId_fkey` FOREIGN KEY (`facultyMentorId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InternshipMilestone` ADD CONSTRAINT `InternshipMilestone_internshipId_fkey` FOREIGN KEY (`internshipId`) REFERENCES `Internship`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InternshipEvaluation` ADD CONSTRAINT `InternshipEvaluation_internshipId_fkey` FOREIGN KEY (`internshipId`) REFERENCES `Internship`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InternshipEvaluation` ADD CONSTRAINT `InternshipEvaluation_evaluatorId_fkey` FOREIGN KEY (`evaluatorId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
