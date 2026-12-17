-- Offers for a job as well as an internship, tied to the application they answer.
ALTER TABLE `InternshipOffer`
  ADD COLUMN `kind` VARCHAR(12) NOT NULL DEFAULT 'INTERNSHIP',
  ADD COLUMN `ctc` INTEGER NULL,
  ADD COLUMN `fixedCtc` INTEGER NULL,
  ADD COLUMN `conditions` VARCHAR(1000) NULL,
  ADD COLUMN `applicationId` VARCHAR(191) NULL,
  MODIFY COLUMN `months` INTEGER NULL;
CREATE INDEX `InternshipOffer_applicationId_idx` ON `InternshipOffer`(`applicationId`);
ALTER TABLE `InternshipOffer` ADD CONSTRAINT `InternshipOffer_applicationId_fkey`
  FOREIGN KEY (`applicationId`) REFERENCES `Application`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- The job whose rounds an interview process runs.
ALTER TABLE `InterviewProcess` ADD COLUMN `jobId` VARCHAR(191) NULL;
CREATE INDEX `InterviewProcess_jobId_idx` ON `InterviewProcess`(`jobId`);
ALTER TABLE `InterviewProcess` ADD CONSTRAINT `InterviewProcess_jobId_fkey`
  FOREIGN KEY (`jobId`) REFERENCES `Job`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- When and where one student's round happens.
CREATE TABLE `InterviewSlot` (
  `id` VARCHAR(191) NOT NULL,
  `inviteId` VARCHAR(191) NOT NULL,
  `roundOrder` INTEGER NOT NULL,
  `startsAt` DATETIME(3) NOT NULL,
  `isOnline` BOOLEAN NOT NULL DEFAULT true,
  `place` TEXT NULL,
  `note` VARCHAR(500) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `InterviewSlot_inviteId_roundOrder_key`(`inviteId`, `roundOrder`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `InterviewSlot` ADD CONSTRAINT `InterviewSlot_inviteId_fkey`
  FOREIGN KEY (`inviteId`) REFERENCES `InterviewInvite`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
