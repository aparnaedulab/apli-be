-- Learn: remember every go at a lesson's check - how many, and the best.

-- AlterTable
ALTER TABLE `LearnProgress` ADD COLUMN `bestScore` INTEGER NULL,
    ADD COLUMN `tries` INTEGER NOT NULL DEFAULT 0;

