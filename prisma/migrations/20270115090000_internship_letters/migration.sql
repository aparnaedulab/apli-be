-- Completion letters for internships, with a public check code.
ALTER TABLE `Internship`
  ADD COLUMN `letterCode` VARCHAR(20) NULL,
  ADD COLUMN `letterIssuedAt` DATETIME(3) NULL,
  ADD COLUMN `letterIssuedById` VARCHAR(191) NULL,
  ADD COLUMN `letterHash` VARCHAR(64) NULL;

CREATE UNIQUE INDEX `Internship_letterCode_key` ON `Internship`(`letterCode`);
