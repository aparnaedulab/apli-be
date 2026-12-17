-- Learn: courses of lessons (video, notes, quick check), and each student's progress.

-- CreateTable
CREATE TABLE `LearnCourse` (
    `id` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `summary` TEXT NULL,
    `stream` VARCHAR(80) NOT NULL DEFAULT 'General',
    `level` VARCHAR(20) NULL,
    `practiceTestId` VARCHAR(191) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT false,
    `collegeId` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NULL,
    `submittedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `LearnCourse_isActive_idx`(`isActive`),
    INDEX `LearnCourse_collegeId_idx`(`collegeId`),
    INDEX `LearnCourse_createdById_idx`(`createdById`),
    INDEX `LearnCourse_practiceTestId_idx`(`practiceTestId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `LearnLesson` (
    `id` VARCHAR(191) NOT NULL,
    `courseId` VARCHAR(191) NOT NULL,
    `section` VARCHAR(80) NULL,
    `title` VARCHAR(191) NOT NULL,
    `videoUrl` VARCHAR(500) NULL,
    `notes` TEXT NULL,
    `minutes` INTEGER NULL,
    `position` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `LearnLesson_courseId_position_idx`(`courseId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `LearnQuestion` (
    `id` VARCHAR(191) NOT NULL,
    `lessonId` VARCHAR(191) NOT NULL,
    `stem` TEXT NOT NULL,
    `options` JSON NOT NULL,
    `answerIndex` INTEGER NOT NULL,
    `explanation` TEXT NULL,
    `position` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `LearnQuestion_lessonId_position_idx`(`lessonId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `LearnProgress` (
    `id` VARCHAR(191) NOT NULL,
    `lessonId` VARCHAR(191) NOT NULL,
    `candidateId` VARCHAR(191) NOT NULL,
    `score` INTEGER NULL,
    `total` INTEGER NULL,
    `answers` JSON NULL,
    `completedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `LearnProgress_candidateId_idx`(`candidateId`),
    UNIQUE INDEX `LearnProgress_lessonId_candidateId_key`(`lessonId`, `candidateId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `LearnCourse` ADD CONSTRAINT `LearnCourse_collegeId_fkey` FOREIGN KEY (`collegeId`) REFERENCES `College`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LearnCourse` ADD CONSTRAINT `LearnCourse_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LearnCourse` ADD CONSTRAINT `LearnCourse_practiceTestId_fkey` FOREIGN KEY (`practiceTestId`) REFERENCES `BaselineTest`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LearnLesson` ADD CONSTRAINT `LearnLesson_courseId_fkey` FOREIGN KEY (`courseId`) REFERENCES `LearnCourse`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LearnQuestion` ADD CONSTRAINT `LearnQuestion_lessonId_fkey` FOREIGN KEY (`lessonId`) REFERENCES `LearnLesson`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LearnProgress` ADD CONSTRAINT `LearnProgress_lessonId_fkey` FOREIGN KEY (`lessonId`) REFERENCES `LearnLesson`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LearnProgress` ADD CONSTRAINT `LearnProgress_candidateId_fkey` FOREIGN KEY (`candidateId`) REFERENCES `Candidate`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

