-- Group discussions: one sitting of a group discussion round, and each student in it with their marks.
CREATE TABLE `GroupDiscussion` (
  `id` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `processId` VARCHAR(191) NOT NULL,
  `roundOrder` INTEGER NOT NULL,
  `topic` TEXT NOT NULL,
  `startsAt` DATETIME(3) NOT NULL,
  `durationMin` INTEGER NOT NULL DEFAULT 20,
  `isOnline` BOOLEAN NOT NULL DEFAULT true,
  `place` TEXT NULL,
  `note` VARCHAR(500) NULL,
  `createdById` VARCHAR(191) NOT NULL,
  `decidedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `GroupDiscussion_companyId_startsAt_idx`(`companyId`, `startsAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `GroupDiscussion` ADD CONSTRAINT `GroupDiscussion_companyId_fkey`
  FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `GroupDiscussion` ADD CONSTRAINT `GroupDiscussion_processId_fkey`
  FOREIGN KEY (`processId`) REFERENCES `InterviewProcess`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `GroupDiscussionSeat` (
  `id` VARCHAR(191) NOT NULL,
  `discussionId` VARCHAR(191) NOT NULL,
  `inviteId` VARCHAR(191) NOT NULL,
  `scores` JSON NULL,
  `notes` TEXT NULL,
  UNIQUE INDEX `GroupDiscussionSeat_discussionId_inviteId_key`(`discussionId`, `inviteId`),
  INDEX `GroupDiscussionSeat_inviteId_idx`(`inviteId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `GroupDiscussionSeat` ADD CONSTRAINT `GroupDiscussionSeat_discussionId_fkey`
  FOREIGN KEY (`discussionId`) REFERENCES `GroupDiscussion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `GroupDiscussionSeat` ADD CONSTRAINT `GroupDiscussionSeat_inviteId_fkey`
  FOREIGN KEY (`inviteId`) REFERENCES `InterviewInvite`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
