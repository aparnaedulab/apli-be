-- Coding pads for live interviews, and each company's own coding questions.
CREATE TABLE `CodePad` (
  `id` VARCHAR(191) NOT NULL,
  `inviteId` VARCHAR(191) NOT NULL,
  `roundOrder` INTEGER NOT NULL,
  `question` TEXT NULL,
  `language` VARCHAR(20) NOT NULL DEFAULT 'python',
  `code` LONGTEXT NOT NULL,
  `version` INTEGER NOT NULL DEFAULT 0,
  `penUserId` VARCHAR(191) NULL,
  `penUntil` DATETIME(3) NULL,
  `closedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `CodePad_inviteId_roundOrder_key`(`inviteId`, `roundOrder`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `CodePad` ADD CONSTRAINT `CodePad_inviteId_fkey`
  FOREIGN KEY (`inviteId`) REFERENCES `InterviewInvite`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `CodeQuestion` (
  `id` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `title` VARCHAR(160) NOT NULL,
  `prompt` TEXT NOT NULL,
  `starter` TEXT NULL,
  `language` VARCHAR(20) NULL,
  `createdById` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `CodeQuestion_companyId_idx`(`companyId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `CodeQuestion` ADD CONSTRAINT `CodeQuestion_companyId_fkey`
  FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
