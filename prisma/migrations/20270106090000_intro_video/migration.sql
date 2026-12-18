-- A student's optional recorded introduction of up to a minute.
ALTER TABLE `Candidate` ADD COLUMN `introVideoUrl` VARCHAR(191) NULL,
  ADD COLUMN `introVideoSeconds` INTEGER NULL,
  ADD COLUMN `introVideoAt` DATETIME(3) NULL;
