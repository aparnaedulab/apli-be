-- A company can share a past test's questions as practice in its preparation hub.
ALTER TABLE `Assessment` ADD COLUMN `practiceSharedAt` DATETIME(3) NULL;
