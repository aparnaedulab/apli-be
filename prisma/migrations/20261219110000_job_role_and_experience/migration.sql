-- AlterTable
ALTER TABLE `Job` ADD COLUMN `maxExperienceYears` INTEGER NULL,
    ADD COLUMN `minExperienceYears` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `roleCategory` VARCHAR(40) NULL;
