-- AlterTable
ALTER TABLE `BaselineTest` ADD COLUMN `proctored` BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE `TestTrace` ADD COLUMN `overtimeSec` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `proctor` JSON NULL;
