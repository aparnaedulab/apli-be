-- Who was in an interview's video call, and when.
CREATE TABLE `CallVisit` (
  `id` VARCHAR(191) NOT NULL,
  `inviteId` VARCHAR(191) NOT NULL,
  `roundOrder` INTEGER NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `side` VARCHAR(10) NOT NULL,
  `joinedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `seenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `leftAt` DATETIME(3) NULL,
  INDEX `CallVisit_inviteId_roundOrder_idx`(`inviteId`, `roundOrder`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `CallVisit` ADD CONSTRAINT `CallVisit_inviteId_fkey`
  FOREIGN KEY (`inviteId`) REFERENCES `InterviewInvite`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
