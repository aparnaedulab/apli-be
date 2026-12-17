-- A grievance may be about the university or Apli.ai itself, with no college to handle it.
ALTER TABLE `Grievance` DROP FOREIGN KEY `Grievance_collegeId_fkey`;
ALTER TABLE `Grievance`
    MODIFY `collegeId` VARCHAR(191) NULL,
    MODIFY `level` ENUM('COLLEGE', 'UNIVERSITY', 'PLATFORM') NOT NULL,
    ADD COLUMN `about` VARCHAR(12) NOT NULL DEFAULT 'COLLEGE';
ALTER TABLE `Grievance` ADD CONSTRAINT `Grievance_collegeId_fkey` FOREIGN KEY (`collegeId`) REFERENCES `College`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
