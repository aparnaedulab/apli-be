-- A college's own tests, seen only by its students; and who set a test for a batch.
ALTER TABLE `BaselineTest` ADD COLUMN `collegeId` VARCHAR(191) NULL;
CREATE INDEX `BaselineTest_collegeId_idx` ON `BaselineTest`(`collegeId`);
ALTER TABLE `BaselineTest` ADD CONSTRAINT `BaselineTest_collegeId_fkey` FOREIGN KEY (`collegeId`) REFERENCES `College`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `TestSchedule` ADD COLUMN `collegeId` VARCHAR(191) NULL;
