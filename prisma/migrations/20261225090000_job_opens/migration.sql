-- Which students have opened a job's page, once each. Companies see the count only.
CREATE TABLE `JobOpen` (
  `jobId` VARCHAR(191) NOT NULL,
  `candidateId` VARCHAR(191) NOT NULL,
  `firstAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `JobOpen_candidateId_idx`(`candidateId`),
  PRIMARY KEY (`jobId`, `candidateId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `JobOpen` ADD CONSTRAINT `JobOpen_jobId_fkey`
  FOREIGN KEY (`jobId`) REFERENCES `Job`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `JobOpen` ADD CONSTRAINT `JobOpen_candidateId_fkey`
  FOREIGN KEY (`candidateId`) REFERENCES `Candidate`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
