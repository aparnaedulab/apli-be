-- Reviews need the platform team's approval before the home page shows them.
ALTER TABLE `WorkSimulationReview`
  ADD COLUMN `homeStatus` ENUM('PENDING', 'APPROVED', 'HIDDEN') NOT NULL DEFAULT 'PENDING',
  ADD COLUMN `homeDecidedAt` DATETIME(3) NULL,
  ADD COLUMN `homeDecidedBy` VARCHAR(191) NULL;

-- What is already on the home page stays there: it was live before approval existed.
UPDATE `WorkSimulationReview` SET `homeStatus` = 'APPROVED', `homeDecidedAt` = NOW(3) WHERE `onHomePage` = true AND `comment` IS NOT NULL;

CREATE INDEX `WorkSimulationReview_onHomePage_homeStatus_idx` ON `WorkSimulationReview`(`onHomePage`, `homeStatus`);
