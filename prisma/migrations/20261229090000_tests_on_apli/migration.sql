-- Tests taken on Apli.ai: the questions on the test, and each student's clock and answers.
ALTER TABLE `Assessment` ADD COLUMN `questions` JSON NULL, ADD COLUMN `passPct` INTEGER NULL;
ALTER TABLE `AssessmentAssignment` ADD COLUMN `startedAt` DATETIME(3) NULL, ADD COLUMN `answers` JSON NULL;
