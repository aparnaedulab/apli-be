-- Group discussions on video: a visit may belong to a sitting rather than (only) an invite.
ALTER TABLE `CallVisit` MODIFY `inviteId` VARCHAR(191) NULL;
ALTER TABLE `CallVisit` ADD COLUMN `discussionId` VARCHAR(191) NULL;
CREATE INDEX `CallVisit_discussionId_idx` ON `CallVisit`(`discussionId`);
ALTER TABLE `CallVisit` ADD CONSTRAINT `CallVisit_discussionId_fkey`
  FOREIGN KEY (`discussionId`) REFERENCES `GroupDiscussion`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
